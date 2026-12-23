import { randomUUID } from 'node:crypto'
import type { Card, DoorControl, TimeProfile } from '@uhppote-desk/protocol'
import type {
  ImportCardDto,
  ImportDoorDto,
  ImportPreviewDto,
  ImportProfileDto,
  ImportResultDto,
  Language,
} from '@uhppote-desk/shared'
import { translate } from '@uhppote-desk/shared'
import { HttpError } from '../auth/auth.js'
import type { Db } from '../db/database.js'
import type { ControllerRepo, PeopleRepo, ScheduleRepo, TimeProfileRecord, TreeRepo } from '../db/repos.js'
import type { Actor, ControllerGateway } from '../gateway/gateway.js'
import type { AuditLog } from '../db/audit.js'
import { addDays, localDate } from '../util/time.js'
import type { SyncService } from './sync.js'
import type { VendorDb, VendorPerson } from './vendorDb.js'

/** A preview is kept this long for the confirmation. */
const PREVIEW_TTL_MS = 30 * 60_000
const DEFAULT_FROM = '2000-01-01'
const DEFAULT_TO = '2099-12-31'

interface PlannedCard extends ImportCardDto {
  /** existing / code: the person in UHPPOTE Desk */
  personId: number | null
  firstCard: boolean[]
}

interface Plan {
  preview: ImportPreviewDto
  cards: PlannedCard[]
  /** Time profiles to create. */
  newProfiles: TimeProfileRecord[]
  others: (VendorPerson & { taken: boolean })[]
  expires: number
}

/**
 * Import of a controller already in use (e.g. with the original software): cards with their door permissions, PIN
 * and validity, time profiles and door mode/delay are read from the controller; people's names, employee numbers,
 * departments and door/profile names come from the original software's database when it is given. Nothing is
 * written to the controller: after the import UHPPOTE Desk matches it.
 */
export class ControllerImportService {
  private readonly plans = new Map<string, Plan>()

  constructor(
    private readonly db: Db,
    private readonly deps: {
      gateway: ControllerGateway
      controllers: ControllerRepo
      people: PeopleRepo
      schedule: ScheduleRepo
      departments: TreeRepo
      sync: SyncService
      audit: AuditLog
    },
  ) {}

  /** Cards on the controller and cards UHPPOTE Desk would send to it (to suggest the import). */
  async check(actor: Actor, controllerId: number): Promise<{ controllerCards: number; configuredCards: number }> {
    const controllerCards = await this.deps.gateway.run(
      actor,
      controllerId,
      'get-cards',
      null,
      (c, t) => c.getCards(t),
      {
        audit: false,
      },
    )
    return { controllerCards, configuredCards: this.deps.sync.desiredCards(controllerId).size }
  }

  async preview(
    actor: Actor,
    controllerId: number,
    vendor: { name: string; db: VendorDb } | null,
    lang: Language,
  ): Promise<ImportPreviewDto> {
    this.prune()
    const { controllers, people, schedule } = this.deps
    const controller = controllers.get(controllerId)
    if (!controller) throw new HttpError(404, 'controllerNotFound')
    const doorRecords = controllers.doors(controllerId)

    // --- read the controller (read-only) ---------------------------------------------------------------------
    const snapshot = await this.deps.gateway.run(
      actor,
      controllerId,
      'import-read',
      { file: vendor?.name ?? null },
      async (client, t) => {
        const cards = await client.listCards(t)
        const profiles: TimeProfile[] = []
        for (let id = 2; id <= 254; id++) {
          const p = await client.getTimeProfile(t, id)
          if (p) profiles.push(p)
        }
        const doors: DoorControl[] = []
        for (const d of doorRecords) doors.push(await client.getDoorControl(t, d.door))
        return { cards, profiles, doors }
      },
    )

    const warnings: ImportPreviewDto['warnings'] = []
    const fileController = vendor ? vendor.db.controllers.includes(controller.serial) : false
    if (vendor && !fileController)
      warnings.push({ code: 'fileWithoutController', params: { serial: controller.serial } })

    // --- time profiles ---------------------------------------------------------------------------------------
    const profiles: ImportProfileDto[] = []
    const newProfiles: TimeProfileRecord[] = []
    const available = new Set<number>()
    for (const p of snapshot.profiles) {
      available.add(p.id)
      const record: TimeProfileRecord = {
        id: p.id,
        name:
          vendor?.db.profileNames.get(p.id) ??
          schedule.profile(p.id)?.name ??
          translate(lang, 'controllerImport.profileName', { id: p.id }),
        validFrom: p.from ?? DEFAULT_FROM,
        validTo: p.to ?? DEFAULT_TO,
        weekdays: [...p.weekdays],
        segments: p.segments.map((s) => ({ start: s.start, end: s.end })),
        linkedTo: p.linkedTo || null,
      }
      const existing = schedule.profile(p.id)
      if (!existing) {
        newProfiles.push(record)
        profiles.push({ id: p.id, name: record.name, status: 'new' })
      } else if (sameProfile(existing, record)) {
        profiles.push({ id: p.id, name: existing.name, status: 'same' })
      } else {
        profiles.push({ id: p.id, name: existing.name, status: 'conflict' })
        warnings.push({ code: 'profileConflict', params: { id: p.id } })
      }
    }

    // --- doors -----------------------------------------------------------------------------------------------
    const doors: ImportDoorDto[] = snapshot.doors.map((dc) => {
      const record = doorRecords.find((d) => d.door === dc.door)!
      const fileName = vendor?.db.doors.find(
        (d) => d.controllerSerial === controller.serial && d.door === dc.door,
      )?.name
      return {
        door: dc.door,
        name: record.name,
        newName: fileName && fileName !== record.name ? fileName : null,
        mode: dc.mode,
        delay: dc.delay,
      }
    })

    // --- cards -----------------------------------------------------------------------------------------------
    const byCard = new Map((vendor?.db.people ?? []).filter((p) => p.card).map((p) => [p.card!, p]))
    const usedCodes = new Set<string>()
    const cards: PlannedCard[] = snapshot.cards.map((c) =>
      this.planCard(c, byCard, available, warnings, usedCodes, lang),
    )

    // --- people of the file that are not on this controller ---------------------------------------------------
    const onController = new Set(snapshot.cards.map((c) => c.card))
    const others = (vendor?.db.people ?? [])
      .filter((p) => !(p.card && onController.has(p.card)))
      .filter((p) => !(p.code && people.getByCode(p.code)))
      .map((p) => {
        const owner = p.card ? people.cardByNumber(p.card) : undefined
        const taken = !!owner
        if (taken) warnings.push({ code: 'otherCardTaken', params: { card: p.card!, name: owner!.personName ?? '?' } })
        return { ...p, taken }
      })

    const preview: ImportPreviewDto = {
      importId: randomUUID(),
      controllerId,
      file: vendor ? { name: vendor.name, people: vendor.db.people.length, fileController } : null,
      cards: cards.map(({ personId: _p, firstCard: _f, ...dto }) => dto),
      profiles,
      doors,
      others: others.map((p) => ({
        code: p.code,
        name: p.name,
        card: p.taken ? null : p.card,
        department: p.department,
      })),
      warnings,
    }
    this.plans.set(preview.importId, { preview, cards, newProfiles, others, expires: Date.now() + PREVIEW_TTL_MS })
    return preview
  }

  private planCard(
    c: Card,
    byCard: Map<number, VendorPerson>,
    available: Set<number>,
    warnings: ImportPreviewDto['warnings'],
    usedCodes: Set<string>,
    lang: Language,
  ): PlannedCard {
    const { people } = this.deps
    const doors = c.doors.map((p) => {
      if (!p) return null
      if (p === 1) return 1
      if (available.has(p)) return p
      warnings.push({ code: 'profileMissing', params: { card: c.card, profile: p } })
      return null
    })
    const base = {
      card: c.card,
      doors,
      pin: c.pin,
      from: c.from ?? localDate(),
      to: c.to ?? addDays(localDate(), 365 * 10),
      firstCard: [...c.firstCard],
    }
    const existingCard = people.cardByNumber(c.card)
    if (existingCard?.personId) {
      const p = people.get(existingCard.personId)!
      return {
        ...base,
        match: 'existing',
        personId: p.id,
        name: personName(p),
        code: p.code,
        department: p.departmentName,
      }
    }
    const v = byCard.get(c.card)
    if (v) {
      const sameCode = v.code ? people.getByCode(v.code) : undefined
      if (sameCode)
        return {
          ...base,
          match: 'code',
          personId: sameCode.id,
          name: personName(sameCode),
          code: sameCode.code,
          department: sameCode.departmentName,
        }
      const code = this.uniqueCode(v.code || `C${c.card}`, usedCodes)
      return {
        ...base,
        match: 'file',
        personId: null,
        name: v.name || code,
        code,
        department: v.department,
      }
    }
    return {
      ...base,
      match: 'placeholder',
      personId: null,
      name: translate(lang, 'controllerImport.placeholderName', { card: c.card }),
      code: this.uniqueCode(`C${c.card}`, usedCodes),
      department: null,
    }
  }

  /** Employee number not used by anyone (in UHPPOTE Desk nor earlier in this import). */
  private uniqueCode(code: string, used: Set<string>): string {
    let candidate = code
    for (let n = 2; used.has(candidate) || this.deps.people.getByCode(candidate); n++) candidate = `${code}-${n}`
    used.add(candidate)
    return candidate
  }

  apply(actor: Actor, controllerId: number, opts: { importId: string; importOthers: boolean; doorNames: boolean }) {
    this.prune()
    const plan = this.plans.get(opts.importId)
    if (!plan || plan.preview.controllerId !== controllerId) throw new HttpError(409, 'importExpired')
    const { controllers, people, schedule, departments } = this.deps
    const doorRecords = controllers.doors(controllerId)
    const doorId = new Map(doorRecords.map((d) => [d.door, d.id]))
    const result: Omit<ImportResultDto, 'differences'> = {
      peopleCreated: 0,
      peopleMatched: 0,
      cards: 0,
      permissions: 0,
      profiles: 0,
      doors: 0,
      others: 0,
    }

    this.db.tx(() => {
      for (const p of plan.newProfiles) {
        if (schedule.profile(p.id)) continue
        schedule.saveProfile(p)
        result.profiles++
      }
      for (const d of plan.preview.doors) {
        const record = doorRecords.find((r) => r.door === d.door)!
        const name = opts.doorNames && d.newName ? d.newName : record.name
        if (name !== record.name || d.mode !== record.mode || d.delay !== record.delay) {
          controllers.updateDoor(record.id, { ...record, name, mode: d.mode, delay: d.delay })
          result.doors++
        }
      }
      for (const c of plan.cards) {
        let personId = c.personId
        if (personId === null) {
          personId = people.create({
            code: c.code,
            firstName: '',
            lastName: c.name,
            departmentId: c.department ? departments.ensurePath(c.department) : null,
            email: '',
            phone: '',
            notes: '',
            pin: c.pin,
            validFrom: c.from,
            validTo: c.to,
            active: true,
            shiftId: null,
          })
          result.peopleCreated++
        } else {
          result.peopleMatched++
        }
        const card = people.cardByNumber(c.card)
        if (!card) {
          people.createCard(c.card, personId)
          result.cards++
        } else if (card.personId !== personId || card.status !== 'active') {
          people.updateCard(card.id, personId, 'active')
          result.cards++
        }
        // the controller is the reference for its own doors; permissions on other controllers are kept
        const mine = new Set(doorRecords.map((d) => d.id))
        const keep = people.permissions(personId).filter((p) => !mine.has(p.doorId))
        const read = c.doors.flatMap((profile, i) => {
          const id = doorId.get(i + 1)
          return profile && id
            ? [{ doorId: id, profileId: profile === 1 ? null : profile, firstCard: c.firstCard[i]! }]
            : []
        })
        people.setPermissions(personId, [...keep.map(({ personId: _, ...p }) => p), ...read])
        result.permissions += read.length
      }
      if (opts.importOthers) {
        const used = new Set<string>()
        for (const o of plan.others) {
          if (o.code && people.getByCode(o.code)) continue
          const code = this.uniqueCode(o.code || `N3000-${o.id}`, used)
          const personId = people.create({
            code,
            firstName: '',
            lastName: o.name || code,
            departmentId: o.department ? departments.ensurePath(o.department) : null,
            email: '',
            phone: '',
            notes: '',
            pin: o.pin,
            validFrom: o.from ?? localDate(),
            validTo: o.to ?? addDays(localDate(), 365 * 10),
            active: true,
            shiftId: null,
          })
          if (o.card && !o.taken && !people.cardByNumber(o.card)) people.createCard(o.card, personId)
          result.others++
        }
      }
    })
    this.plans.delete(opts.importId)
    this.deps.audit.log(actor, 'import-controller', `controller:${controllers.get(controllerId)?.serial}`, {
      file: plan.preview.file?.name ?? null,
      ...result,
    })
    return result
  }

  private prune(): void {
    const now = Date.now()
    for (const [id, p] of this.plans) if (p.expires < now) this.plans.delete(id)
  }
}

function personName(p: { firstName: string; lastName: string }): string {
  return `${p.lastName} ${p.firstName}`.trim()
}

function sameProfile(a: TimeProfileRecord, b: TimeProfileRecord): boolean {
  return (
    a.validFrom === b.validFrom &&
    a.validTo === b.validTo &&
    (a.linkedTo ?? null) === (b.linkedTo ?? null) &&
    JSON.stringify(a.weekdays) === JSON.stringify(b.weekdays) &&
    JSON.stringify(a.segments) === JSON.stringify(b.segments)
  )
}
