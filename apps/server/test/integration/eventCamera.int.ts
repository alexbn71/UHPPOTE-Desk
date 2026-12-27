/**
 * Door cameras: the camera address of a door (administrators only, password hidden), the camera test, a photo for
 * every swipe of a door with a camera, the plate read at the door before or after a swipe, the plate's photo when
 * the door has no camera, old events without photo, live updates and the retention of the photos.
 */
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { FakeController } from '@uhppote-desk/protocol/testing'
import type { DoorDto, EventDto, PlateReaderKeyDto, WsMessage } from '@uhppote-desk/shared'
import { buildApp } from '../../src/app.js'
import type { AppConfig } from '../../src/config.js'
import { createContext, type AppContext } from '../../src/context.js'
import type { IntegrationEvent } from '../../src/services/integrationEvents.js'
import { localDateTime } from '../../src/util/time.js'

const SERIAL = 423187763
const PASSWORD = 'Camera-Test-1'
const DOOR_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0xd0, 0x01, 0xff, 0xd9])
const PLATE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x9a, 0x7e, 0xff, 0xd9])
const CARD = 10058400

let fake: FakeController
let ctx: AppContext
let app: FastifyInstance
let cookie = ''
let controllerId = 0
let dataDir = ''
let camera: http.Server
let base = ''
/** Authorization headers received by the camera. */
const auth: (string | undefined)[] = []
let cameraRequests = 0
const published: IntegrationEvent[] = []
const updates: EventDto[] = []

const quiet = {
  info: () => undefined,
  warn: () => undefined,
  error: (m: string) => console.error(m),
  debug: () => undefined,
}

function config(dir: string): AppConfig {
  return {
    httpPort: 0,
    httpHost: '127.0.0.1',
    dataDir: dir,
    secureCookies: false,
    sessionHours: 1,
    adminPassword: PASSWORD,
    adminPasswordFromLegacyVariable: false,
    webDir: null,
    uhppote: {
      bindAddress: '127.0.0.1',
      broadcast: '127.0.0.1:1',
      listen: '127.0.0.1:0',
      listenerPublic: null,
      timeoutMs: 400,
      retries: 1,
      debug: false,
    },
    healthIntervalSec: 3600,
    collectIntervalSec: 3600,
    timeSyncThresholdSec: 0,
    initialBackfill: 100,
    backupHour: -1,
    backupKeep: 1,
    mqtt: null,
    publicUrl: null,
  }
}

async function api(method: string, url: string, body?: unknown): Promise<LightMyRequestResponse> {
  return app.inject({
    method: method as 'GET',
    url: `/api${url}`,
    headers: { cookie },
    ...(body !== undefined ? { payload: body as object } : {}),
  })
}

const doorId = (n: number) => ctx.controllers.doorByNumber(controllerId, n)!.id
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Swipes a card on the fake controller and collects the event; returns it as stored. */
async function swipe(door: number): Promise<EventDto> {
  const ev = fake.swipe(CARD, door)
  await ctx.eventService.collect(controllerId)
  const row = ctx.db.get<{ id: number }>('SELECT id FROM events WHERE controller_id = ? AND idx = ?', [
    controllerId,
    ev.index,
  ])!
  return ctx.events.get(row.id)!
}

async function waitFor<T>(fn: () => T | undefined | null | false, ms = 3000): Promise<T> {
  const end = Date.now() + ms
  for (;;) {
    const v = fn()
    if (v) return v
    if (Date.now() > end) throw new Error('timeout')
    await sleep(20)
  }
}

async function plateReader(door: number, snapshot = false): Promise<string> {
  const r = await api('POST', '/plate-readers', {
    name: `Camera ${door}`,
    doorId: doorId(door),
    passageSeconds: 0,
    openDoor: false,
    snapshotUrl: snapshot ? `${base}/plate.jpg` : '',
  })
  expect(r.statusCode, r.body).toBe(200)
  return (r.json() as PlateReaderKeyDto).key
}

const readPlate = (key: string, plate: string) =>
  app.inject({ method: 'GET', url: `/api/plates/read?key=${key}&plate=${plate}`, remoteAddress: '10.0.0.1' })

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uhd-camera-'))
  fake = new FakeController({ id: SERIAL })
  await fake.start()
  camera = http.createServer((req, res) => {
    cameraRequests++
    auth.push(req.headers.authorization)
    if (req.url?.startsWith('/door.jpg')) res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(DOOR_JPEG)
    else if (req.url?.startsWith('/plate.jpg')) res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(PLATE_JPEG)
    else if (req.url?.startsWith('/page')) res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>')
    else res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => camera.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(camera.address() as AddressInfo).port}`
  ctx = createContext(config(dataDir), quiet, ':memory:')
  await ctx.auth.ensureAdmin(PASSWORD)
  app = await buildApp(ctx)
  const login = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: 'admin', password: PASSWORD },
  })
  cookie = `uhd_session=${login.cookies.find((c) => c.name === 'uhd_session')!.value}`
  controllerId = ctx.controllers.create({
    serial: SERIAL,
    name: 'Gate',
    host: fake.endpoint.host,
    port: fake.endpoint.port,
    transport: 'udp',
    zoneId: null,
    enabled: true,
  })
  ctx.integrationEvents.start()
  ctx.integrationEvents.on('event', (e) => published.push(e))
  ctx.hub.on('message', (m: WsMessage) => {
    if (m.type === 'eventUpdate') updates.push(m.event)
  })
  ctx.eventCamera.start()
})

beforeEach(() => {
  published.length = 0
  updates.length = 0
  auth.length = 0
  fake.clockOffsetMs = 0
})

afterAll(async () => {
  ctx.eventCamera.stop()
  await app.close()
  ctx.db.close()
  await fake.stop()
  await new Promise((resolve) => camera.close(resolve))
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('door camera settings', () => {
  it('keep the address (and its password) for administrators only', async () => {
    expect((await api('GET', `/doors/${doorId(1)}/camera`)).json()).toEqual({ url: '' })
    expect((await api('PUT', `/doors/${doorId(1)}/camera`, { url: 'ftp://camera/x.jpg' })).statusCode).toBe(400)
    const url = `${base.replace('http://', 'http://cam:s3cret@')}/door.jpg`
    expect((await api('PUT', `/doors/${doorId(1)}/camera`, { url })).statusCode).toBe(200)
    expect((await api('GET', `/doors/${doorId(1)}/camera`)).json()).toEqual({ url })
    const doors = (await api('GET', '/doors')).json() as DoorDto[]
    expect(doors.find((d) => d.id === doorId(1))!.hasCamera).toBe(true)
    expect(doors.find((d) => d.id === doorId(2))!.hasCamera).toBe(false)
    expect(JSON.stringify(doors)).not.toContain('s3cret')
    expect(JSON.stringify(ctx.db.all('SELECT details FROM audit_log'))).not.toContain('s3cret')
    expect((await app.inject({ method: 'GET', url: `/api/doors/${doorId(1)}/camera` })).statusCode).toBe(401)
  })

  it('test an address: the image, the user and password as Basic authorisation, errors', async () => {
    const ok = await api('POST', '/doors/camera/test', {
      url: `${base.replace('http://', 'http://cam:s3cret@')}/door.jpg`,
    })
    expect(ok.statusCode, ok.body).toBe(200)
    expect(ok.headers['content-type']).toBe('image/jpeg')
    expect(ok.rawPayload.equals(DOOR_JPEG)).toBe(true)
    expect(auth.at(-1)).toBe(`Basic ${Buffer.from('cam:s3cret').toString('base64')}`)
    const page = await api('POST', '/doors/camera/test', { url: `${base}/page` })
    expect(page.statusCode).toBe(400)
    expect(page.json().code).toBe('cameraTestFailed')
    expect((await api('POST', '/doors/camera/test', { url: `${base}/missing.jpg` })).json().code).toBe(
      'cameraTestFailed',
    )
    expect((await api('POST', '/doors/camera/test', { url: 'http://127.0.0.1:1/x.jpg' })).json().code).toBe(
      'cameraTestFailed',
    )
  })
})

describe('photos of the events', () => {
  it('a swipe on a door with a camera gets its photo, sent to the web app as an update', async () => {
    const e = await swipe(1)
    expect(e.type).toBe(1)
    const withPhoto = await waitFor(() => ctx.events.get(e.id)?.hasPhoto && ctx.events.get(e.id))
    expect(withPhoto.hasPhoto).toBe(true)
    expect(updates.some((u) => u.id === e.id && u.hasPhoto)).toBe(true)
    const photo = await api('GET', `/events/${e.id}/photo`)
    expect(photo.statusCode).toBe(200)
    expect(photo.headers['content-type']).toBe('image/jpeg')
    expect(photo.rawPayload.equals(DOOR_JPEG)).toBe(true)
    // the camera got the password as Basic authorisation
    expect(auth.at(-1)).toBe(`Basic ${Buffer.from('cam:s3cret').toString('base64')}`)
    expect((await app.inject({ method: 'GET', url: `/api/events/${e.id}/photo` })).statusCode).toBe(401)
  })

  it('no photo for a door without camera, nor for an event that happened minutes ago', async () => {
    const other = await swipe(2)
    await sleep(300)
    expect(ctx.events.get(other.id)!.hasPhoto).toBe(false)
    expect((await api('GET', `/events/${other.id}/photo`)).statusCode).toBe(404)

    const before = cameraRequests
    fake.clockOffsetMs = -5 * 60_000 // collected late: the photo would show something else
    const old = await swipe(1)
    await sleep(300)
    expect(ctx.events.get(old.id)!.hasPhoto).toBe(false)
    expect(cameraRequests).toBe(before)
  })

  it('swipes at the same moment share one photo', async () => {
    await sleep(1100) // the photo of the previous swipes is no longer shared
    const before = cameraRequests
    fake.swipe(CARD, 1)
    fake.swipe(CARD + 1, 1)
    await ctx.eventService.collect(controllerId)
    const rows = ctx.db.all<{ id: number }>('SELECT id FROM events ORDER BY id DESC LIMIT 2')
    await waitFor(() => rows.every((r) => ctx.events.get(r.id)!.hasPhoto))
    expect(cameraRequests - before).toBe(1)
  })

  it('photos older than the retention are deleted, the events stay', async () => {
    const e = await swipe(1)
    await waitFor(() => ctx.events.get(e.id)?.hasPhoto)
    const file = ctx.db.get<{ photo: string }>('SELECT photo FROM events WHERE id = ?', [e.id])!.photo
    expect(fs.existsSync(path.join(dataDir, 'events', file))).toBe(true)
    expect(ctx.eventCamera.purgePhotos(new Date(Date.now() + 31 * 86_400_000))).toBeGreaterThan(0)
    expect(fs.existsSync(path.join(dataDir, 'events', file))).toBe(false)
    expect(ctx.events.get(e.id)!.hasPhoto).toBe(false)
  })
})

describe('plates of the swipes', () => {
  it('a plate read just before the swipe is in the event and in its integration data', async () => {
    const key = await plateReader(1)
    expect((await readPlate(key, 'AB123CD')).statusCode).toBe(200)
    const e = await swipe(1)
    expect(e.plate).toBe('AB123CD')
    expect(e.plateReadId).toBe(ctx.plates.reads({ limit: 1, offset: 0 }).rows[0]!.id)
    const access = published.find((p) => p.event?.id === e.id)!
    expect(access.type).toBe('access.denied')
    expect(access.data.plate).toBe('AB123CD')
    const listed = (await api('GET', '/events?limit=5&offset=0')).json() as { rows: EventDto[] }
    expect(listed.rows.find((r) => r.id === e.id)!.plate).toBe('AB123CD')
  })

  it('a plate read just after the swipe is added to it', async () => {
    const key = await plateReader(3)
    const e = await swipe(3)
    expect(e.plate).toBeNull()
    await readPlate(key, 'XY987ZW')
    expect(ctx.events.get(e.id)!.plate).toBe('XY987ZW')
    expect(updates.some((u) => u.id === e.id && u.plate === 'XY987ZW')).toBe(true)
  })

  it('a plate read too long before, or at another door, is not linked', async () => {
    const key = await plateReader(4)
    await readPlate(key, 'OLD111AA')
    // the reading happened 2 minutes ago
    ctx.db.run('UPDATE plate_reads SET at = ? WHERE plate = ?', [
      localDateTime(new Date(Date.now() - 120_000)),
      'OLD111AA',
    ])
    expect((await swipe(4)).plate).toBeNull()
    // door 2 has no plate reader: the readings of door 4 do not count
    await readPlate(key, 'NEW222BB')
    expect((await swipe(2)).plate).toBeNull()
  })

  it('without a door camera, the event shows the photo of its plate reading', async () => {
    ctx.db.run("UPDATE plate_reads SET at = '2000-01-01 00:00:00'") // older readings out of the way
    const key = await plateReader(2, true)
    await readPlate(key, 'PH0T0AA')
    const e = await swipe(2)
    expect(e.plate).toBe('PH0T0AA')
    expect(e.hasPhoto).toBe(true)
    const photo = await api('GET', `/events/${e.id}/photo`)
    expect(photo.statusCode).toBe(200)
    expect(photo.rawPayload.equals(PLATE_JPEG)).toBe(true)
  })
})
