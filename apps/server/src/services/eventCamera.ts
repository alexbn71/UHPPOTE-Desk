import fs from 'node:fs'
import path from 'node:path'
import type { Logger } from '@uhppote-desk/protocol'
import { Reason } from '@uhppote-desk/protocol'
import type { EventDto, WsMessage } from '@uhppote-desk/shared'
import type { Db } from '../db/database.js'
import type { ControllerRepo, EventRepo } from '../db/repos.js'
import type { LiveHub } from '../gateway/gateway.js'
import { fetchSnapshot, maskUrl } from '../util/snapshot.js'
import { localDateTime, parseLocal } from '../util/time.js'

/** A plate read up to this long before a card swipe belongs to it (the vehicle arrives, then the driver swipes). */
export const PLATE_BEFORE_MS = 30_000
/** …or up to this long after it (the camera reads the plate while the gate opens). */
export const PLATE_AFTER_MS = 10_000
/** Events older than this when they reach the server (collected later, backfill) get no photo: it would be wrong. */
export const PHOTO_MAX_AGE_MS = 60_000
/** Events of the same door within this time share one photo instead of asking the camera again. */
const SHARED_PHOTO_MS = 1000

/** Card swipes always; of the other events, those where someone passes or forces the door. */
const PHOTO_REASONS = new Set<number>([
  Reason.PushButtonOk,
  Reason.ForcedOpen,
  Reason.RemoteOpenDoor,
  Reason.RemoteOpenDoorUsb,
])

const CARD_SWIPE = 1

/** 'YYYY-MM-DD HH:mm:ss' moved by `ms`. */
const shift = (at: string, ms: number) => localDateTime(new Date(parseLocal(at).getTime() + ms))

/**
 * Door cameras: every card swipe, exit button, remote opening and forced door of a door with a camera gets a photo
 * taken when the event arrives; a card swipe also gets the plate read at the same door (by a plate reader of that
 * door) just before or after it.
 */
export class EventCameraService {
  /** Photo being taken for a door, shared by the events of the same moment. */
  private readonly inflight = new Map<number, { at: number; photo: Promise<Buffer | null> }>()
  private readonly onHub = (m: WsMessage) => {
    if (m.type === 'event') void this.takePhoto(m.event)
  }
  private cleanupTimer: NodeJS.Timeout | null = null
  /** The clock, replaceable in tests. */
  now: () => number = Date.now

  constructor(
    private readonly db: Db,
    private readonly deps: { controllers: ControllerRepo; events: EventRepo; hub: LiveHub },
    private readonly opts: { photoDir: string; photoDays: number; logger?: Logger | undefined },
  ) {}

  start(): void {
    this.deps.hub.on('message', this.onHub)
    const run = () => {
      try {
        const n = this.purgePhotos()
        if (n > 0) this.opts.logger?.info?.(`events: ${n} photos older than ${this.opts.photoDays} days deleted`)
      } catch (err) {
        this.opts.logger?.error?.(`event photos cleanup: ${(err as Error).message}`)
      }
    }
    run()
    this.cleanupTimer = setInterval(run, 3600_000)
    this.cleanupTimer.unref()
  }

  stop(): void {
    this.deps.hub.off('message', this.onHub)
    if (this.cleanupTimer) clearInterval(this.cleanupTimer)
    this.cleanupTimer = null
  }

  // --- plates -------------------------------------------------------------------------------------------

  /**
   * Links a new card swipe to the plate read at its door just before it, before the event is published: the
   * integrations (webhooks, MQTT, notifications) then get the plate too. Returns the event as stored.
   */
  linkPlate(e: EventDto): EventDto {
    if (e.type !== CARD_SWIPE || !e.timestamp || e.door < 1) return e
    const door = this.deps.controllers.doorByNumber(e.controllerId, e.door)
    if (!door) return e
    const read = this.db.get<{ id: number; plate: string }>(
      `SELECT id, plate FROM plate_reads
       WHERE door_id = ? AND at <= ? AND COALESCE(last_seen_at, at) >= ?
       ORDER BY ABS(julianday(COALESCE(last_seen_at, at)) - julianday(?)), id DESC LIMIT 1`,
      [door.id, shift(e.timestamp, PLATE_AFTER_MS), shift(e.timestamp, -PLATE_BEFORE_MS), e.timestamp],
    )
    if (!read) return e
    this.db.run('UPDATE events SET plate = ?, plate_read_id = ? WHERE id = ?', [read.plate, read.id, e.id])
    return this.deps.events.get(e.id) ?? e
  }

  /**
   * A plate read after the card swipe (the camera reads it while the gate opens): linked to the swipes of that
   * door without a plate, and the updated events are sent to the web app.
   */
  plateRead(read: { id: number; doorId: number | null; at: string; plate: string }): void {
    if (read.doorId === null) return
    const door = this.deps.controllers.door(read.doorId)
    if (!door) return
    const rows = this.db.all<{ id: number }>(
      `SELECT id FROM events
       WHERE controller_id = ? AND door = ? AND type = ? AND plate IS NULL AND timestamp >= ? AND timestamp <= ?`,
      [door.controllerId, door.door, CARD_SWIPE, shift(read.at, -PLATE_AFTER_MS), shift(read.at, PLATE_BEFORE_MS)],
    )
    for (const r of rows) {
      this.db.run('UPDATE events SET plate = ?, plate_read_id = ? WHERE id = ?', [read.plate, read.id, r.id])
      this.publishUpdate(r.id)
    }
  }

  // --- photos -------------------------------------------------------------------------------------------

  /** Takes the photo of a new event, if its door has a camera and the event is happening now. */
  async takePhoto(e: EventDto): Promise<void> {
    if (this.opts.photoDays <= 0 || e.door < 1 || !e.timestamp) return
    if (e.type !== CARD_SWIPE && !PHOTO_REASONS.has(e.reason)) return
    if (Math.abs(this.now() - parseLocal(e.timestamp).getTime()) > PHOTO_MAX_AGE_MS) return
    const door = this.deps.controllers.doorByNumber(e.controllerId, e.door)
    if (!door?.hasCamera) return
    const photo = await this.snapshot(door.id)
    if (!photo) return
    const rel = path.join(e.timestamp.slice(0, 7), `${e.id}.jpg`)
    try {
      fs.mkdirSync(path.join(this.opts.photoDir, e.timestamp.slice(0, 7)), { recursive: true })
      fs.writeFileSync(path.join(this.opts.photoDir, rel), photo)
      this.db.run('UPDATE events SET photo = ? WHERE id = ?', [rel.replaceAll('\\', '/'), e.id])
    } catch (err) {
      this.opts.logger?.warn?.(`event photo ${e.id}: ${(err as Error).message}`)
      return
    }
    this.publishUpdate(e.id)
  }

  private snapshot(doorId: number): Promise<Buffer | null> {
    const t = this.now()
    const current = this.inflight.get(doorId)
    if (current && t - current.at < SHARED_PHOTO_MS) return current.photo
    const url = this.deps.controllers.doorCamera(doorId)
    const photo = url
      ? fetchSnapshot(url).catch((err: Error) => {
          this.opts.logger?.warn?.(`door camera ${maskUrl(url)}: ${err.message}`)
          return null
        })
      : Promise.resolve(null)
    this.inflight.set(doorId, { at: t, photo })
    void photo.finally(() => {
      if (this.inflight.get(doorId)?.photo === photo && this.now() - t >= SHARED_PHOTO_MS) this.inflight.delete(doorId)
    })
    return photo
  }

  /** The photo of an event (JPEG): its own, otherwise the one of the plate reading linked to it. */
  photo(eventId: number, platePhoto: (readId: number) => Buffer | null): Buffer | null {
    const r = this.db.get<{ photo: string | null; plate_read_id: number | null }>(
      'SELECT photo, plate_read_id FROM events WHERE id = ?',
      [eventId],
    )
    if (!r) return null
    if (r.photo) {
      try {
        return fs.readFileSync(path.join(this.opts.photoDir, r.photo))
      } catch {
        // deleted meanwhile: try the plate's photo
      }
    }
    return r.plate_read_id !== null ? platePhoto(r.plate_read_id) : null
  }

  /** Deletes the photos older than the retention; the events themselves are kept. */
  purgePhotos(now = new Date()): number {
    const limit = localDateTime(new Date(now.getTime() - this.opts.photoDays * 86_400_000))
    const old = this.db.all<{ id: number; photo: string }>(
      'SELECT id, photo FROM events WHERE photo IS NOT NULL AND timestamp < ?',
      [limit],
    )
    for (const r of old) {
      try {
        fs.rmSync(path.join(this.opts.photoDir, r.photo), { force: true })
      } catch {
        // already gone
      }
      this.db.run('UPDATE events SET photo = NULL WHERE id = ?', [r.id])
    }
    return old.length
  }

  private publishUpdate(eventId: number): void {
    const event = this.deps.events.get(eventId)
    if (event) this.deps.hub.publishEventUpdate(event)
  }
}
