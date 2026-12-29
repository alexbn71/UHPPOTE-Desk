import { Reason } from '@uhppote-desk/protocol'
import type { EventDto, OpenSource } from '@uhppote-desk/shared'
import type { Db } from '../db/database.js'
import type { EventRepo } from '../db/repos.js'
import { localDateTime, parseLocal } from '../util/time.js'

/** The controller's event of a remote opening is linked to the request sent within this time of it. */
export const REMOTE_OPEN_MATCH_MS = 30_000
/** Requests never linked to an event (controller offline, event lost) are forgotten after this time. */
const REMOTE_OPEN_KEEP_MS = 3_600_000

const REMOTE_OPEN_REASONS = new Set<number>([Reason.RemoteOpenDoor, Reason.RemoteOpenDoorUsb])

/** Who asked for a remote opening. */
export interface OpenOrigin {
  kind: OpenSource
  name: string
  /** The person the pass belongs to: the opening becomes that person's access. */
  personId?: number | null
  guestPassId?: number | null
}

/** A request recorded before the opening: cancelled if the controller refuses it. */
export interface PendingOpen {
  cancel(): void
}

/** 'YYYY-MM-DD HH:mm:ss' moved by `ms`. */
const shift = (at: string, ms: number) => localDateTime(new Date(parseLocal(at).getTime() + ms))

/**
 * Who opened a door remotely. The controller records a remote opening without saying who asked for it (its card
 * number means nothing): every opening sent by UHPPOTE Desk is recorded just before it is sent, and the event of
 * the controller is then linked to it. An opening by a pass that belongs to a person becomes that person's access.
 */
export class RemoteOpenService {
  constructor(
    private readonly db: Db,
    private readonly events: EventRepo,
  ) {}

  begin(origin: OpenOrigin, controllerId: number, door: number): PendingOpen {
    const now = localDateTime()
    this.db.run('DELETE FROM remote_opens WHERE at < ?', [shift(now, -REMOTE_OPEN_KEEP_MS)])
    const id = this.db.run(
      'INSERT INTO remote_opens (at, controller_id, door, kind, name, person_id, guest_pass_id) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [now, controllerId, door, origin.kind, origin.name, origin.personId ?? null, origin.guestPassId ?? null],
    ).lastInsertRowid
    return {
      cancel: () => void this.db.run('DELETE FROM remote_opens WHERE id = ? AND event_id IS NULL', [id]),
    }
  }

  /**
   * Links a new remote opening event to the request sent for it (the nearest in time, at the same door), before
   * the event is published: the integrations then know who opened. Returns the event as stored.
   */
  link(e: EventDto): EventDto {
    if (!REMOTE_OPEN_REASONS.has(e.reason) || e.door < 1) return e
    // the controller's clock, or the arrival time (a controller whose clock is off)
    const at = e.timestamp ?? e.receivedAt
    const r = this.db.get<{
      id: number
      kind: OpenSource
      name: string
      person_id: number | null
      guest_pass_id: number | null
    }>(
      `SELECT id, kind, name, person_id, guest_pass_id FROM remote_opens
       WHERE controller_id = ? AND door = ? AND event_id IS NULL
         AND (at BETWEEN ? AND ? OR at BETWEEN ? AND ?)
       ORDER BY ABS(julianday(at) - julianday(?)), id LIMIT 1`,
      [
        e.controllerId,
        e.door,
        shift(at, -REMOTE_OPEN_MATCH_MS),
        shift(at, REMOTE_OPEN_MATCH_MS),
        shift(e.receivedAt, -REMOTE_OPEN_MATCH_MS),
        e.receivedAt,
        at,
      ],
    )
    if (!r) return e
    this.db.run('UPDATE remote_opens SET event_id = ? WHERE id = ?', [e.id, r.id])
    // the card number of a remote opening means nothing: the person is the pass's, if any
    this.db.run('UPDATE events SET opened_by_kind = ?, opened_by = ?, guest_pass_id = ?, person_id = ? WHERE id = ?', [
      r.kind,
      r.name,
      r.guest_pass_id,
      r.kind === 'guest' ? r.person_id : null,
      e.id,
    ])
    return this.events.get(e.id) ?? e
  }
}
