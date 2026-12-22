import type { ControllerStatus, Logger } from '@uhppote-desk/protocol'
import { parseEndpoint } from '@uhppote-desk/protocol'
import { errorInfo } from '@uhppote-desk/shared'
import type { ControllerRepo } from '../db/repos.js'
import type { Actor, ControllerGateway } from '../gateway/gateway.js'
import { localDateTime, parseLocal } from '../util/time.js'
import type { EventService } from './events.js'

/** Minimum interval between two automatic corrections of the same controller from its status clock. */
const STATUS_SYNC_MIN_INTERVAL_MS = 5 * 60_000

/**
 * Periodic monitoring of the controllers:
 * - status polling (online/offline, door state);
 * - on offline→online: firmware read, listener check, event collection;
 * - clock drift check and correction: precise check once an hour, plus the clock in every status reply, so that a
 *   controller that lost its time (power cut) or a daylight saving change is corrected at the next poll.
 */
export class HealthService {
  private timer: NodeJS.Timeout | null = null
  private readonly lastTimeCheck = new Map<number, number>()
  private readonly lastStatusSync = new Map<number, number>()
  private busy = false

  constructor(
    private readonly gateway: ControllerGateway,
    private readonly controllers: ControllerRepo,
    private readonly events: EventService,
    private readonly opts: {
      intervalSec: number
      timeSyncThresholdSec: number
      listenerPublic: string | null
      listenerInterval: (controllerId: number) => number
      /** Called after the offline→online checks (e.g. to restore a controller that lost its memory). */
      afterBackOnline?: ((controllerId: number) => Promise<void>) | undefined
      logger?: Logger | undefined
    },
  ) {}

  start(): void {
    if (this.timer) return
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.opts.intervalSec * 1000)
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  async tick(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      await Promise.all(
        this.controllers
          .list()
          .filter((c) => c.enabled)
          .map((c) => this.check(c.id)),
      )
    } finally {
      this.busy = false
    }
  }

  async check(controllerId: number): Promise<void> {
    const hub = this.gateway.hub
    const wasOnline = hub.state(controllerId).online
    try {
      const status = await this.gateway.run(null, controllerId, 'health', null, (client, t) => client.getStatus(t), {
        audit: false,
      })
      this.events.onStatus(status)
      // the expansion board outputs are only in the vendor status (long packet): its failure is not "offline"
      await this.events
        .refreshExpansion(controllerId)
        .catch((err) => this.opts.logger?.debug?.(`expansion status ${controllerId}: ${(err as Error).message}`))
      if (!wasOnline) await this.onBackOnline(controllerId)
      await this.checkStatusClock(controllerId, status)
      await this.checkTime(controllerId)
    } catch (err) {
      if (wasOnline) this.opts.logger?.warn?.(`controller ${controllerId} offline: ${(err as Error).message}`)
      hub.patch(controllerId, { online: false, lastError: (err as Error).message, lastErrorInfo: errorInfo(err) })
    }
  }

  private async onBackOnline(controllerId: number): Promise<void> {
    const c = this.controllers.get(controllerId)!
    this.opts.logger?.info?.(`controller ${c.serial} online`)
    await this.gateway.run(
      null,
      controllerId,
      'health',
      null,
      async (client, t) => {
        const info = await client.getController(t)
        this.controllers.markSeen(c.id, localDateTime(), info.version)
        await this.ensureListener(controllerId)
      },
      { audit: false },
    )
    this.lastTimeCheck.delete(controllerId)
    await this.events.collect(controllerId)
    await this.opts.afterBackOnline?.(controllerId)
  }

  /** Points the controller's listener at this server, if configured and different. */
  async ensureListener(controllerId: number): Promise<boolean> {
    if (!this.opts.listenerPublic) return false
    const { host, port } = parseEndpoint(this.opts.listenerPublic, 60001)
    const interval = this.opts.listenerInterval(controllerId)
    return this.gateway.run(null, controllerId, 'set-listener', { host, port, interval }, async (client, t) => {
      const current = await client.getListener(t)
      if (current.address === host && current.port === port && current.interval === interval) return false
      await client.setListener(t, { address: host, port, interval })
      this.opts.logger?.info?.(`event listener of controller ${t.id} set to ${host}:${port}`)
      return true
    })
  }

  /** Checks the clock drift (at most once an hour) and corrects it beyond the threshold. */
  private async checkTime(controllerId: number): Promise<void> {
    const last = this.lastTimeCheck.get(controllerId) ?? 0
    if (Date.now() - last < 3600_000) return
    this.lastTimeCheck.set(controllerId, Date.now())
    const drift = await this.measureDrift(controllerId)
    if (drift !== null && this.opts.timeSyncThresholdSec > 0 && Math.abs(drift) > this.opts.timeSyncThresholdSec) {
      await this.syncTime(controllerId, null)
    }
  }

  /**
   * Corrects the clock when the time in the status reply is beyond the threshold (or not a valid date, as after a
   * power cut), without waiting for the hourly check. At most once every few minutes per controller, so that a
   * controller refusing the time does not get a command at every poll.
   */
  private async checkStatusClock(controllerId: number, status: ControllerStatus): Promise<void> {
    const threshold = this.opts.timeSyncThresholdSec
    if (threshold <= 0 || !status.systemTime) return
    const drift = status.systemDate
      ? Math.round((parseLocal(`${status.systemDate} ${status.systemTime}`).getTime() - Date.now()) / 1000)
      : null
    if (drift !== null && Math.abs(drift) <= threshold) return
    const last = this.lastStatusSync.get(controllerId) ?? 0
    if (Date.now() - last < STATUS_SYNC_MIN_INTERVAL_MS) return
    this.lastStatusSync.set(controllerId, Date.now())
    const c = this.controllers.get(controllerId)
    const time = status.systemDate ? `${status.systemDate} ${status.systemTime}` : `invalid date, ${status.systemTime}`
    this.opts.logger?.warn?.(
      `controller ${c?.serial ?? controllerId} clock is ${time} (${drift === null ? 'not set' : `${drift} s off`}): correcting it`,
    )
    try {
      await this.syncTime(controllerId, null, { reason: 'clock', drift })
      // the precise hourly check starts again from here
      this.lastTimeCheck.set(controllerId, Date.now())
    } catch (err) {
      this.opts.logger?.warn?.(
        `controller ${c?.serial ?? controllerId}: setting the time failed: ${(err as Error).message}`,
      )
    }
  }

  async measureDrift(controllerId: number): Promise<number | null> {
    const time = await this.gateway.run(null, controllerId, 'get-time', null, (client, t) => client.getTime(t), {
      audit: false,
    })
    const drift = time ? Math.round((parseLocal(time).getTime() - Date.now()) / 1000) : null
    this.gateway.hub.patch(controllerId, { controllerTime: time, driftSeconds: drift })
    return drift
  }

  async syncTime(controllerId: number, actor: Actor, details: Record<string, unknown> = {}): Promise<string | null> {
    const now = localDateTime()
    const result = await this.gateway.run(actor, controllerId, 'set-time', { time: now, ...details }, (client, t) =>
      client.setTime(t, now),
    )
    this.gateway.hub.patch(controllerId, { controllerTime: result, driftSeconds: 0 })
    return result
  }
}
