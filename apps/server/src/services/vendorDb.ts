/**
 * Reads the database of the controllers' original Windows software (Access/Jet file, usually iCCard3000.mdb):
 * people, departments, controllers, doors, permissions and time profile names. Read-only; the file is parsed in
 * memory with mdb-reader (pure JavaScript, no Access or drivers needed).
 */

export interface VendorPerson {
  /** Internal id of the original software (links permissions). */
  id: number
  /** Employee number, trimmed (the original software pads it with spaces). */
  code: string
  name: string
  card: number | null
  department: string | null
  from: string | null
  to: string | null
  pin: number
}

export interface VendorDoor {
  controllerSerial: number
  door: number
  name: string
}

export interface VendorDb {
  people: VendorPerson[]
  doors: VendorDoor[]
  controllers: number[]
  /** Time profile names by id. */
  profileNames: Map<number, string>
}

export class VendorDbError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

type Row = Record<string, unknown>

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : v === null || v === undefined ? '' : String(v))
/** Jet dates have no time zone: mdb-reader returns them as UTC, so the UTC date is the stored date. */
const ymd = (v: unknown): string | null =>
  v instanceof Date && !isNaN(v.getTime()) ? v.toISOString().slice(0, 10) : null

export async function readVendorDb(buf: Buffer): Promise<VendorDb> {
  const { default: MDBReader } = await import('mdb-reader')
  let reader: InstanceType<typeof MDBReader>
  try {
    reader = new MDBReader(buf)
    reader.getTableNames()
  } catch {
    throw new VendorDbError('importFileUnreadable')
  }
  const tables = new Set(reader.getTableNames())
  if (!tables.has('t_b_Consumer')) throw new VendorDbError('importFileNotVendor')
  const rows = (table: string): Row[] => (tables.has(table) ? (reader.getTable(table).getData() as Row[]) : [])

  const groups = new Map(rows('t_b_Group').map((g) => [num(g.f_GroupID), str(g.f_GroupName)]))
  const controllers = new Map(rows('t_b_Controller').map((c) => [num(c.f_ControllerID), num(c.f_ControllerSN)]))

  const people: VendorPerson[] = rows('t_b_Consumer').map((p) => {
    const card = num(p.f_CardNO)
    const group = num(p.f_GroupID)
    return {
      id: num(p.f_ConsumerID) ?? 0,
      code: str(p.f_ConsumerNO),
      name: str(p.f_ConsumerName),
      card: card && card > 0 ? card : null,
      department: (group && groups.get(group)) || null,
      from: ymd(p.f_BeginYMD),
      to: ymd(p.f_EndYMD),
      pin: num(p.f_PIN) ?? 0,
    }
  })
  const doors: VendorDoor[] = rows('t_b_Door').flatMap((d) => {
    const serial = controllers.get(num(d.f_ControllerID))
    const door = num(d.f_DoorNO)
    return serial && door ? [{ controllerSerial: serial, door, name: str(d.f_DoorName) }] : []
  })
  const profileNames = new Map<number, string>()
  for (const s of rows('t_b_ControlSeg')) {
    const id = num(s.f_ControlSegID)
    const name = str(s.f_ControlSegName)
    if (id && name) profileNames.set(id, name)
  }
  return {
    people,
    doors,
    controllers: [...controllers.values()].filter((s): s is number => s !== null),
    profileNames,
  }
}
