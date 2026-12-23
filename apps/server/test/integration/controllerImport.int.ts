/**
 * Import of a controller already in use with the original software: HTTP API → controller (FakeController loaded as
 * the original software leaves it) + original software database (synthetic .mdb fixture) → people, cards,
 * permissions, time profiles and doors; afterwards database and controller must be aligned.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Card } from '@uhppote-desk/protocol'
import { FakeController } from '@uhppote-desk/protocol/testing'
import type { ImportPreviewDto, ImportResultDto } from '@uhppote-desk/shared'
import { buildApp } from '../../src/app.js'
import type { AppConfig } from '../../src/config.js'
import { createContext, type AppContext } from '../../src/context.js'

const LISTEN_PORT = 60037
/** Same serial as the controller in the fixture database. */
const SERIAL = 423187770
const FIXTURE = path.join(import.meta.dirname, '../fixtures/original-software.mdb')

let fake: FakeController
let ctx: AppContext
let app: FastifyInstance
let cookie = ''
let controllerId = 0
let dataDir = ''

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined, debug: () => undefined }

function config(dir: string): AppConfig {
  return {
    httpPort: 0,
    httpHost: '127.0.0.1',
    dataDir: dir,
    secureCookies: false,
    sessionHours: 1,
    adminPassword: 'Password-123',
    adminPasswordFromLegacyVariable: false,
    webDir: null,
    uhppote: {
      bindAddress: '127.0.0.1',
      broadcast: '127.0.0.1:1',
      listen: `127.0.0.1:${LISTEN_PORT}`,
      listenerPublic: `127.0.0.1:${LISTEN_PORT}`,
      timeoutMs: 400,
      retries: 1,
      debug: false,
    },
    healthIntervalSec: 3600,
    collectIntervalSec: 3600,
    timeSyncThresholdSec: 30,
    initialBackfill: 0,
    backupHour: -1,
    backupKeep: 1,
    mqtt: null,
    publicUrl: null,
  }
}

function api(method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> {
  return app.inject({
    method: method as 'GET',
    url: `/api${url}`,
    headers: { cookie, 'accept-language': 'it' },
    ...(body !== undefined ? { payload: body as object } : {}),
  })
}

/** POST with a multipart `file`, as the browser sends it. */
function upload(url: string, name: string, content: Buffer): Promise<LightMyRequestResponse> {
  const boundary = '----uhd-test-boundary'
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    content,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ])
  return app.inject({
    method: 'POST',
    url: `/api${url}`,
    headers: { cookie, 'accept-language': 'it', 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload,
  })
}

const card = (number: number, doors: Card['doors'], pin = 0, from = '2026-01-01', to = '2099-12-31'): Card => ({
  card: number,
  from,
  to,
  doors,
  pin,
  firstCard: [false, false, false, false],
})

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uhd-import-'))
  fake = new FakeController({ id: SERIAL })
  await fake.start()
  ctx = createContext(config(dataDir), quiet, ':memory:')
  await ctx.auth.ensureAdmin('Password-123')
  app = await buildApp(ctx)
  const login = await api('POST', '/auth/login', { username: 'admin', password: 'Password-123' })
  cookie = `uhd_session=${login.cookies.find((c) => c.name === 'uhd_session')!.value}`

  controllerId = ctx.controllers.create({
    serial: SERIAL,
    name: 'Sede',
    host: fake.endpoint.host,
    port: fake.endpoint.port,
    transport: 'udp',
    zoneId: null,
    enabled: true,
  })
  // the controller as the original software left it
  await ctx.gateway.run(null, controllerId, 'test-setup', null, async (client, t) => {
    await client.setTimeProfile(t, {
      id: 2,
      from: '2026-01-01',
      to: '2099-12-31',
      weekdays: [true, true, true, true, true, false, false],
      segments: [{ start: '08:00', end: '18:00' }],
      linkedTo: 0,
    })
    await client.setTimeProfile(t, {
      id: 5,
      from: '2026-01-01',
      to: '2099-12-31',
      weekdays: [false, false, false, false, false, true, true],
      segments: [{ start: '09:00', end: '12:00' }],
      linkedTo: 0,
    })
    await client.putCard(t, card(10058400, [1, 2, 0, 0])) // Rossi Mario in the file
    await client.putCard(t, card(10058401, [1, 0, 0, 0], 1234, '2026-02-01', '2030-06-30')) // Bianchi Laura
    await client.putCard(t, card(30000001, [0, 0, 5, 0])) // not in the file
    await client.putCard(t, card(30000002, [1, 1, 1, 1])) // already in UHPPOTE Desk
    await client.setDoorControl(t, { door: 2, mode: 1, delay: 7 })
  })
  // a person already in UHPPOTE Desk, with a permission on another (fictitious) door that must survive
  const existing = ctx.people.create({
    code: 'E1',
    firstName: 'Paolo',
    lastName: 'Esistente',
    departmentId: null,
    email: '',
    phone: '',
    notes: '',
    pin: 0,
    validFrom: '2026-01-01',
    validTo: '2099-12-31',
    active: true,
    shiftId: null,
  })
  ctx.people.createCard(30000002, existing)
  // a time profile 5 already in UHPPOTE Desk with different hours: kept, reported as conflict
  ctx.schedule.saveProfile({
    id: 5,
    name: 'Weekend (UHPPOTE Desk)',
    validFrom: '2026-01-01',
    validTo: '2099-12-31',
    weekdays: [false, false, false, false, false, true, true],
    segments: [{ start: '10:00', end: '13:00' }],
    linkedTo: null,
  })
})

afterAll(async () => {
  await app.close()
  ctx.db.close()
  await fake.stop()
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('import of a controller in use with the original software', () => {
  it('suggests the import: cards on the controller, none configured', async () => {
    const r = await api('GET', `/controllers/${controllerId}/import/check`)
    expect(r.statusCode).toBe(200)
    // card 30000002 is in the database but without permissions yet
    expect(r.json()).toEqual({ controllerCards: 4, configuredCards: 0 })
  })

  it('rejects a file that is not an Access database, in the language of the request', async () => {
    const r = await upload(`/controllers/${controllerId}/import/preview`, 'x.mdb', Buffer.from('nonsense'))
    expect(r.statusCode).toBe(400)
    expect(r.json().code).toBe('importFileUnreadable')
  })

  let preview: ImportPreviewDto
  it('previews cards, profiles and doors matched with the original software database', async () => {
    const r = await upload(`/controllers/${controllerId}/import/preview`, 'iCCard3000.mdb', fs.readFileSync(FIXTURE))
    expect(r.statusCode).toBe(200)
    preview = r.json()
    expect(preview.file).toEqual({ name: 'iCCard3000.mdb', people: 4, fileController: true })

    const byCard = new Map(preview.cards.map((c) => [c.card, c]))
    expect(byCard.get(10058400)).toMatchObject({
      match: 'file',
      name: 'Rossi Mario',
      code: '101',
      department: 'Produzione',
      doors: [1, 2, null, null],
    })
    expect(byCard.get(10058401)).toMatchObject({
      match: 'file',
      name: 'Bianchi Laura',
      department: 'Uffici\\Amministrazione',
      pin: 1234,
      from: '2026-02-01',
      to: '2030-06-30',
    })
    expect(byCard.get(30000001)).toMatchObject({ match: 'placeholder', name: 'Tessera 30000001', code: 'C30000001' })
    expect(byCard.get(30000002)).toMatchObject({ match: 'existing', name: 'Esistente Paolo', doors: [1, 1, 1, 1] })

    expect(preview.profiles).toEqual([
      { id: 2, name: 'Orario giornaliero', status: 'new' },
      { id: 5, name: 'Weekend (UHPPOTE Desk)', status: 'conflict' },
    ])
    expect(preview.warnings).toContainEqual({ code: 'profileConflict', params: { id: 5 } })
    expect(preview.doors[0]).toMatchObject({ door: 1, newName: 'Ingresso principale', mode: 3, delay: 5 })
    expect(preview.doors[1]).toMatchObject({ door: 2, newName: 'Magazzino', mode: 1, delay: 7 })
    // Verdi (card not on this controller) and Neri (no card)
    expect(preview.others.map((o) => o.name)).toEqual(['Verdi Giuseppe', 'Neri Anna'])
  })

  it('previews without a file: everyone named after the card', async () => {
    const r = await api('POST', `/controllers/${controllerId}/import/preview`, {})
    expect(r.statusCode).toBe(200)
    const p: ImportPreviewDto = r.json()
    expect(p.file).toBeNull()
    expect(p.cards.filter((c) => c.match === 'placeholder')).toHaveLength(3)
    expect(p.doors.every((d) => d.newName === null)).toBe(true)
  })

  it('imports everything: database and controller aligned, nothing written to the controller', async () => {
    const before = JSON.stringify(fake.snapshot().cardSlots)
    const r = await api('POST', `/controllers/${controllerId}/import/apply`, {
      importId: preview.importId,
      importOthers: true,
      doorNames: true,
    })
    expect(r.statusCode).toBe(200)
    const result: ImportResultDto = r.json()
    expect(result).toEqual({
      peopleCreated: 3,
      peopleMatched: 1,
      cards: 3,
      permissions: 8,
      profiles: 1,
      doors: 4,
      others: 2,
      // profile 5 differs, but the comparison is on the cards: they all match
      differences: 0,
    })
    expect(JSON.stringify(fake.snapshot().cardSlots)).toBe(before)

    const rossi = ctx.people.getByCode('101')!
    expect(rossi).toMatchObject({ lastName: 'Rossi Mario', departmentName: 'Produzione', validTo: '2099-12-31' })
    const doors = ctx.controllers.doors(controllerId)
    const doorId = (n: number) => doors.find((d) => d.door === n)!.id
    expect(ctx.people.permissions(rossi.id)).toEqual([
      { personId: rossi.id, doorId: doorId(1), profileId: null, firstCard: false },
      { personId: rossi.id, doorId: doorId(2), profileId: 2, firstCard: false },
    ])
    expect(ctx.people.getByCode('102')).toMatchObject({ pin: 1234, validFrom: '2026-02-01', validTo: '2030-06-30' })
    expect(ctx.people.getByCode('C30000001')).toMatchObject({ lastName: 'Tessera 30000001' })
    expect(ctx.people.getByCode('103')).toMatchObject({ lastName: 'Verdi Giuseppe' })
    expect(ctx.people.cardByNumber(20000003)?.personName).toBe('Verdi Giuseppe')
    expect(ctx.people.permissions(ctx.people.getByCode('103')!.id)).toEqual([])

    expect(doors.map((d) => d.name)).toEqual(['Ingresso principale', 'Magazzino', 'Ufficio', 'Retro'])
    expect(doors[1]).toMatchObject({ mode: 1, delay: 7 })
    expect(ctx.schedule.profile(2)).toMatchObject({
      name: 'Orario giornaliero',
      segments: [{ start: '08:00', end: '18:00' }],
    })
    expect(ctx.schedule.profile(5)!.segments).toEqual([{ start: '10:00', end: '13:00' }])

    const audit = ctx.db.get<{ details: string }>(
      "SELECT details FROM audit_log WHERE action = 'import-controller' ORDER BY id DESC LIMIT 1",
    )
    expect(JSON.parse(audit!.details)).toMatchObject({ file: 'iCCard3000.mdb', peopleCreated: 3 })

    // the synchronisation sends nothing: the database matches the controller
    const diff = (await api('GET', `/controllers/${controllerId}/sync/diff`)).json()
    expect(diff).toMatchObject({ toAdd: [], toUpdate: [], toDelete: [] })
  })

  it('a preview can be used once only', async () => {
    const r = await api('POST', `/controllers/${controllerId}/import/apply`, { importId: preview.importId })
    expect(r.statusCode).toBe(409)
    expect(r.json().code).toBe('importExpired')
  })

  it('a second import of the same controller finds everyone already there', async () => {
    const r = await upload(`/controllers/${controllerId}/import/preview`, 'iCCard3000.mdb', fs.readFileSync(FIXTURE))
    const p: ImportPreviewDto = r.json()
    expect(p.cards.every((c) => c.match === 'existing')).toBe(true)
    expect(p.others).toEqual([])
    const res: ImportResultDto = (
      await api('POST', `/controllers/${controllerId}/import/apply`, { importId: p.importId })
    ).json()
    expect(res).toMatchObject({ peopleCreated: 0, peopleMatched: 4, cards: 0, differences: 0 })
  })

  it('is reserved to administrators', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/controllers/${controllerId}/import/check` })
    expect(r.statusCode).toBe(401)
  })
})
