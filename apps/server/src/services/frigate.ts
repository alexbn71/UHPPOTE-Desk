/** A plate recognised by Frigate on one of its cameras. */
export interface FrigatePlate {
  camera: string
  plate: string
  /** Id of Frigate's tracked object (the vehicle). */
  objectId: string
}

/**
 * The plate in a Frigate message: `<prefix>/tracked_object_update` with type `lpr` (`plate`: "EB-846TR"), or
 * `<prefix>/events` with a `recognized_license_plate` in `after` (Frigate 0.18 sends `["EB-846TR", 0.94]`, plate and
 * score; a plain string is accepted too). Null for any other message.
 */
export function frigatePlate(kind: 'tracked_object_update' | 'events', payload: Buffer): FrigatePlate | null {
  let m: unknown
  try {
    m = JSON.parse(payload.toString())
  } catch {
    return null
  }
  if (!m || typeof m !== 'object') return null
  const o = (kind === 'events' ? (m as { after?: unknown }).after : m) as Record<string, unknown> | undefined
  if (!o || typeof o !== 'object') return null
  if (kind === 'tracked_object_update' && o.type !== 'lpr') return null
  const value = kind === 'events' ? o.recognized_license_plate : o.plate
  const plate = Array.isArray(value) ? value[0] : value
  if (typeof plate !== 'string' || !plate.trim() || typeof o.camera !== 'string') return null
  return { camera: o.camera, plate: plate.trim(), objectId: typeof o.id === 'string' ? o.id : '' }
}
