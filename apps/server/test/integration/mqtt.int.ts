/**
 * MQTT bridge: Home Assistant discovery, states, events and door commands,
 * against an in-process broker (aedes) and the FakeController.
 */
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { Aedes } from 'aedes'
import mqtt, { type MqttClient } from 'mqtt'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FakeController } from '@uhppote-desk/protocol/testing'
import type { AppConfig } from '../../src/config.js'
import { createContext, type AppContext } from '../../src/context.js'
import type { IntegrationEvent } from '../../src/services/integrationEvents.js'
import { EVENT_TYPE_INPUT } from '@uhppote-desk/shared'

const LISTEN_PORT = 60032
const SERIAL = 423187758
const OPEN_DOOR = 0x40

let broker: Aedes
let brokerServer: net.Server
let brokerUrl = ''
let fake: FakeController
let ctx: AppContext
let ha: MqttClient
let controllerId = 0
let dataDir = ''
/** Last payload per topic seen by the "Home Assistant" client ('' = deleted). */
const seen = new Map<string, string>()
const received: { topic: string; payload: string }[] = []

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
    initialBackfill: 100,
    backupHour: -1,
    backupKeep: 1,
    mqtt: {
      url: brokerUrl,
      username: null,
      password: null,
      baseTopic: 'uhd',
      discoveryPrefix: 'homeassistant',
      doorControl: true,
      language: 'it',
      frigateTopic: 'frigate',
    },
    publicUrl: null,
  }
}

async function waitFor(cond: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now()
  while (!cond()) {
    if (Date.now() - start > timeoutMs) throw new Error('condition not met within the timeout')
    await new Promise((r) => setTimeout(r, 25))
  }
}

const json = (topic: string) => JSON.parse(seen.get(topic)!) as Record<string, any>
const configTopic = (component: string, objectId: string) =>
  `homeassistant/${component}/uhppote_desk/uhppote_desk_${SERIAL}_${objectId}/config`

beforeAll(async () => {
  broker = await Aedes.createBroker()
  brokerServer = net.createServer(broker.handle)
  await new Promise<void>((r) => brokerServer.listen(0, '127.0.0.1', r))
  brokerUrl = `mqtt://127.0.0.1:${(brokerServer.address() as net.AddressInfo).port}`

  // a stale config left by a previous run (door that no longer exists): must be removed
  const stale = await mqtt.connectAsync(brokerUrl)
  await stale.publishAsync(configTopic('button', 'door9_open_door'), '{"name":"old"}', { retain: true, qos: 1 })
  await stale.endAsync()

  ha = await mqtt.connectAsync(brokerUrl)
  ha.on('message', (topic, payload) => {
    seen.set(topic, payload.toString())
    received.push({ topic, payload: payload.toString() })
  })
  await ha.subscribeAsync(['homeassistant/#', 'uhd/#'], { qos: 1 })

  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uhd-mqtt-'))
  fake = new FakeController({ id: SERIAL })
  await fake.start()
  ctx = createContext(config(dataDir), quiet, ':memory:')
  await ctx.eventService.startListener()
  controllerId = ctx.controllers.create({
    serial: SERIAL,
    name: 'Ingresso',
    host: fake.endpoint.host,
    port: fake.endpoint.port,
    transport: 'udp',
    zoneId: null,
    enabled: true,
  })
  await ctx.health.check(controllerId)
  ctx.mqtt!.start()
})

afterAll(async () => {
  await ctx.mqtt?.stop()
  await ctx.eventService.stopListener()
  ctx.db.close()
  await fake.stop()
  await ha.endAsync()
  await new Promise<void>((r) => broker.close(() => r()))
  await new Promise<void>((r) => brokerServer.close(() => r()))
  fs.rmSync(dataDir, { recursive: true, force: true })
})

describe('Home Assistant discovery', () => {
  it('publishes the controller and door devices', async () => {
    await waitFor(() => seen.has(configTopic('button', 'door4_open_door')))
    expect(ctx.mqtt!.connected).toBe(true)
    expect(seen.get('uhd/status')).toBe('online')

    const connectivity = json(configTopic('binary_sensor', 'connectivity'))
    expect(connectivity).toMatchObject({
      device_class: 'connectivity',
      state_topic: `uhd/${SERIAL}/availability`,
      device: {
        identifiers: [`uhppote_desk_${SERIAL}`],
        name: 'Ingresso',
        manufacturer: 'UHPPOTE',
        sw_version: 'v8.92',
      },
    })

    const open = json(configTopic('button', 'door1_open_door'))
    expect(open).toMatchObject({
      name: 'Apri', // MQTT_LANGUAGE=it
      command_topic: `uhd/${SERIAL}/door/1/open`,
      device: {
        identifiers: [`uhppote_desk_${SERIAL}_door1`],
        name: 'Ingresso - Door 1',
        via_device: `uhppote_desk_${SERIAL}`,
      },
      availability_mode: 'all',
    })
    expect(json(configTopic('binary_sensor', 'door2_open'))).toMatchObject({
      device_class: 'door',
      state_topic: `uhd/${SERIAL}/state`,
    })
    expect(json(configTopic('event', 'door3_access'))).toMatchObject({
      event_types: ['granted', 'denied', 'door', 'alarm'],
    })
  })

  it('removes stale configs left on the broker', async () => {
    await waitFor(() => seen.get(configTopic('button', 'door9_open_door')) === '')
  })

  it('publishes availability and state', async () => {
    await waitFor(() => seen.get(`uhd/${SERIAL}/availability`) === 'online')
    expect(json(`uhd/${SERIAL}/state`)).toMatchObject({
      online: true,
      fireAlarm: false,
      doors: { '1': { open: false, unlocked: false } },
    })
  })

  it('removes the entities of a deactivated door', async () => {
    const door = ctx.controllers.doorByNumber(controllerId, 3)!
    ctx.controllers.updateDoor(door.id, { ...door, active: false })
    ctx.mqtt!.refresh(0)
    await waitFor(
      () =>
        seen.get(configTopic('button', 'door3_open_door')) === '' &&
        seen.get(configTopic('event', 'door3_access')) === '',
    )
    expect(json(configTopic('button', 'door2_open_door')).name).toBe('Apri')
  })
})

describe('events and commands', () => {
  it('forwards a denied swipe to the door event entity', async () => {
    fake.swipe(10058400, 1)
    // the event (QoS 0) and last_access (retained, QoS 1) may arrive in either order
    await waitFor(
      () =>
        received.some((m) => m.topic === `uhd/${SERIAL}/door/1/event`) && seen.has(`uhd/${SERIAL}/door/1/last_access`),
    )
    const ev = JSON.parse(received.find((m) => m.topic === `uhd/${SERIAL}/door/1/event`)!.payload)
    expect(ev).toMatchObject({ event_type: 'denied', card: 10058400, granted: false, direction: 'in' })
    expect(json(`uhd/${SERIAL}/door/1/last_access`)).toMatchObject({ card: 10058400, granted: false })
    expect(received.some((m) => m.topic === `uhd/${SERIAL}/event`)).toBe(true)
  })

  it('opens a door from the Home Assistant button, with an audit entry', async () => {
    const before = fake.requestCount.get(OPEN_DOOR) ?? 0
    await ha.publishAsync(`uhd/${SERIAL}/door/2/open`, 'OPEN')
    await waitFor(() => (fake.requestCount.get(OPEN_DOOR) ?? 0) === before + 1)
    await waitFor(() =>
      received.some((m) => m.topic === `uhd/${SERIAL}/door/2/event` && JSON.parse(m.payload).event_type === 'door'),
    )
    const audit = ctx.db.get<{ details: string }>(
      "SELECT details FROM audit_log WHERE action = 'open-door' ORDER BY id DESC LIMIT 1",
    )
    expect(JSON.parse(audit!.details)).toMatchObject({ door: 2, source: 'mqtt' })
  })

  it('publishes a mode select per door, with translated options and the current mode', async () => {
    const select = json(configTopic('select', 'door1_mode'))
    expect(select).toMatchObject({
      name: 'Modalità',
      state_topic: `uhd/${SERIAL}/door/1/mode`,
      command_topic: `uhd/${SERIAL}/door/1/mode/set`,
      options: ['Controllata', 'Normalmente aperta', 'Normalmente chiusa'],
      device: { identifiers: [`uhppote_desk_${SERIAL}_door1`] },
    })
    expect(select.value_template).toContain('"normally_open":"Normalmente aperta"')
    expect(select.command_template).toContain('"Normalmente aperta":"normally_open"')
    await waitFor(() => seen.get(`uhd/${SERIAL}/door/1/mode`) === 'controlled')
  })

  it('sets the door mode from Home Assistant: controller, database, state topic and audit', async () => {
    const door = ctx.controllers.doorByNumber(controllerId, 1)!
    try {
      await ha.publishAsync(`uhd/${SERIAL}/door/1/mode/set`, 'normally_open')
      await waitFor(() => seen.get(`uhd/${SERIAL}/door/1/mode`) === 'normally_open')
      expect(fake.doors[0]).toEqual({ mode: 1, delay: door.delay })
      expect(ctx.controllers.door(door.id)).toMatchObject({ mode: 1, delay: door.delay, name: door.name })
      const audit = ctx.db.get<{ details: string }>(
        "SELECT details FROM audit_log WHERE action = 'set-door-control' ORDER BY id DESC LIMIT 1",
      )
      expect(JSON.parse(audit!.details)).toMatchObject({ door: 1, mode: 1, source: 'mqtt' })

      // the protocol number is accepted too
      await ha.publishAsync(`uhd/${SERIAL}/door/1/mode/set`, '2')
      await waitFor(() => seen.get(`uhd/${SERIAL}/door/1/mode`) === 'normally_closed')
      expect(fake.doors[0]!.mode).toBe(2)
      expect(ctx.controllers.door(door.id)!.mode).toBe(2)
    } finally {
      await ha.publishAsync(`uhd/${SERIAL}/door/1/mode/set`, 'controlled')
      await waitFor(() => seen.get(`uhd/${SERIAL}/door/1/mode`) === 'controlled')
    }
    expect(fake.doors[0]!.mode).toBe(3)
    expect(ctx.controllers.door(door.id)!.mode).toBe(3)
  })

  it('ignores an unknown mode and keeps the controller unchanged when it does not answer', async () => {
    const door = ctx.controllers.doorByNumber(controllerId, 2)!
    seen.delete(`uhd/${SERIAL}/door/2/mode`)
    await ha.publishAsync(`uhd/${SERIAL}/door/2/mode/set`, 'wide_open')
    await waitFor(() => seen.get(`uhd/${SERIAL}/door/2/mode`) === 'controlled')
    expect(fake.doors[1]!.mode).toBe(3)

    // controller offline: the database keeps the old mode and the select goes back to it
    fake.offline = true
    try {
      seen.delete(`uhd/${SERIAL}/door/2/mode`)
      await ha.publishAsync(`uhd/${SERIAL}/door/2/mode/set`, 'normally_open')
      await waitFor(() => seen.get(`uhd/${SERIAL}/door/2/mode`) === 'controlled', 5000)
      expect(ctx.controllers.door(door.id)!.mode).toBe(3)
    } finally {
      fake.offline = false
    }
  })

  it('republishes the mode when the door is changed from the Doors page', async () => {
    const door = ctx.controllers.doorByNumber(controllerId, 4)!
    ctx.controllers.updateDoor(door.id, { ...door, mode: 2 })
    ctx.mqtt!.refresh(0)
    await waitFor(() => seen.get(`uhd/${SERIAL}/door/4/mode`) === 'normally_closed')
    ctx.controllers.updateDoor(door.id, { ...door, mode: 3 })
    ctx.mqtt!.refresh(0)
    await waitFor(() => seen.get(`uhd/${SERIAL}/door/4/mode`) === 'controlled')
  })

  it('turns the fire sensor on at the fire event and off soon after the input is released', async () => {
    const fire = () => json(`uhd/${SERIAL}/state`).fireAlarm as boolean
    // like the real controller: the pushed event has the fire bit still clear, releasing it sends nothing;
    // the health check runs once an hour here, so only the event and the fast polling can change the sensor
    fake.setFireInput(true)
    await waitFor(() => fire() === true, 1000)
    // the fast polling keeps it on while the input is active
    await new Promise((r) => setTimeout(r, 2500))
    expect(fire()).toBe(true)
    fake.setFireInput(false)
    await waitFor(() => fire() === false, 5000)
  })

  it('expansion board: an entity per output and input, state from the vendor status, followed after an alarm', async () => {
    const settings = ctx.controllers.settings(controllerId)
    ctx.controllers.saveSettings(controllerId, {
      ...settings,
      expansionBoard: { ...settings.expansionBoard, installed: true },
    })
    try {
      ctx.mqtt!.refresh(0)
      await waitFor(() => seen.has(configTopic('binary_sensor', 'expansion_input_3')))
      expect(json(configTopic('binary_sensor', 'expansion_output_1')).value_template).toContain('outputs[0]')
      expect(json(configTopic('binary_sensor', 'expansion_input_1')).value_template).toContain('inputs[0]')
      // the health check reads the vendor status
      await ctx.health.check(controllerId)
      await waitFor(() => !!json(`uhd/${SERIAL}/state`).expansion)
      expect(json(`uhd/${SERIAL}/state`).expansion).toEqual({
        outputs: [false, false, false, false],
        fireInput: false,
        inputs: [false, false, false],
      })
      // inputs A1-A3 send no event: the board status is polled
      fake.setExpansionInput(1, true)
      await waitFor(() => json(`uhd/${SERIAL}/state`).expansion?.inputs[0] === true, 5000)
      fake.setExpansionInput(1, false)
      await waitFor(() => json(`uhd/${SERIAL}/state`).expansion?.inputs[0] === false, 5000)
      // an output switched by an alarm is seen without waiting for the next health check, and its end too
      fake.expansionOutputs[1] = true
      fake.raiseAlarm(1, 38)
      await waitFor(() => json(`uhd/${SERIAL}/state`).expansion?.outputs[1] === true, 4000)
      fake.expansionOutputs[1] = false
      await waitFor(() => json(`uhd/${SERIAL}/state`).expansion?.outputs[1] === false, 4000)
    } finally {
      ctx.controllers.saveSettings(controllerId, settings)
      ctx.mqtt!.refresh(0)
    }
    // without the board the output entities are removed
    await waitFor(() => seen.get(configTopic('binary_sensor', 'expansion_output_1')) === '')
  })

  it('expansion board: inputs in use recorded as server events (opened/closed), others ignored', async () => {
    const settings = ctx.controllers.settings(controllerId)
    ctx.controllers.saveSettings(controllerId, {
      ...settings,
      expansionBoard: { ...settings.expansionBoard, installed: true, inputEvents: [true, false, false] },
    })
    const bus: string[] = []
    const onBus = (ev: IntegrationEvent) => {
      if (ev.type.startsWith('input.')) bus.push(`${ev.type} ${String(ev.data.input)}`)
    }
    ctx.integrationEvents.start()
    ctx.integrationEvents.on('event', onBus)
    const inputEvents = () =>
      ctx.events
        .query({ controllerId, type: EVENT_TYPE_INPUT, limit: 50, offset: 0 })
        .rows.map((e) => e.reason)
        .reverse()
    try {
      // the first reading sets the starting state: no event
      await ctx.health.check(controllerId)
      await waitFor(() => !!ctx.hub.state(controllerId).expansion)
      fake.setExpansionInput(2, true) // not in use
      fake.setExpansionInput(1, true)
      await waitFor(() => inputEvents().length === 1, 5000)
      fake.setExpansionInput(1, false)
      await waitFor(() => inputEvents().length === 2, 5000)
      expect(inputEvents()).toEqual([201, 211])
      const [opened] = ctx.events.query({ controllerId, type: EVENT_TYPE_INPUT, limit: 1, offset: 0 }).rows
      expect(opened).toMatchObject({ door: 0, card: 0, granted: false })
      await waitFor(() => bus.length === 2)
      expect(bus).toEqual(['input.opened A1', 'input.closed A1'])
    } finally {
      ctx.integrationEvents.off('event', onBus)
      fake.setExpansionInput(2, false)
      ctx.controllers.saveSettings(controllerId, settings)
      ctx.mqtt!.refresh(0)
    }
  })

  it('corrects a clock lost in a power cut at the next status poll, at most once every few minutes', async () => {
    const lastSetTime = () =>
      ctx.db.get<{ id: number; details: string }>(
        "SELECT id, details FROM audit_log WHERE action = 'set-time' ORDER BY id DESC LIMIT 1",
      )
    const before = lastSetTime()?.id ?? 0
    try {
      fake.clockOffsetMs = -3 * 86400_000 // back to an old date after the power cut
      await ctx.health.check(controllerId)
      expect(Math.abs(fake.clockOffsetMs)).toBeLessThan(2000)
      const audit = lastSetTime()!
      expect(audit.id).toBeGreaterThan(before)
      expect(JSON.parse(audit.details)).toMatchObject({ reason: 'clock' })
      expect(Math.abs(JSON.parse(audit.details).drift + 3 * 86400)).toBeLessThan(5)

      // a second jump right after (e.g. a controller refusing the time) is not chased at every poll
      fake.clockOffsetMs = 3600_000
      await ctx.health.check(controllerId)
      expect(fake.clockOffsetMs).toBe(3600_000)
    } finally {
      fake.clockOffsetMs = 0
    }
  })

  it('Home Assistant: clock drift sensor enabled and a Sync time button on the controller', async () => {
    const drift = json(configTopic('sensor', 'clock_drift'))
    expect(drift.enabled_by_default).toBeUndefined()
    expect(json(configTopic('button', 'sync_time'))).toMatchObject({
      name: 'Sincronizza orologio',
      command_topic: `uhd/${SERIAL}/sync_time`,
      entity_category: 'config',
      device: { identifiers: [`uhppote_desk_${SERIAL}`] },
    })
    try {
      fake.clockOffsetMs = 3600_000 // daylight saving change not corrected yet
      await ha.publishAsync(`uhd/${SERIAL}/sync_time`, 'SYNC')
      await waitFor(() => Math.abs(fake.clockOffsetMs) < 2000)
      await waitFor(() => {
        const a = ctx.db.get<{ details: string }>(
          "SELECT details FROM audit_log WHERE action = 'set-time' ORDER BY id DESC LIMIT 1",
        )
        return !!a && JSON.parse(a.details).source === 'mqtt'
      })
    } finally {
      fake.clockOffsetMs = 0
    }
  })

  it('Frigate: a recognised plate opens the door of the readers of its camera, once per vehicle', async () => {
    const personId = ctx.people.create({
      code: 'FRIGATE1',
      firstName: 'Mario',
      lastName: 'Bianchi',
      departmentId: null,
      email: '',
      phone: '',
      notes: '',
      pin: 0,
      validFrom: '2020-01-01',
      validTo: '2099-12-31',
      active: true,
      shiftId: null,
    })
    const door3 = ctx.controllers.doorByNumber(controllerId, 3)!
    ctx.people.setPermissions(personId, [{ doorId: door3.id, profileId: null, firstCard: false }])
    ctx.plates.addPlate(personId, 'FG123AB', '')
    const reader = (name: string, frigateCamera: string, enabled = true) =>
      ctx.plates.createReader({
        name,
        doorId: door3.id,
        snapshotUrl: '',
        frigateCamera,
        passageSeconds: 0,
        gateInput: 'open',
        gateCycleSeconds: 60,
        openDoor: true,
        enabled,
      }).reader
    const gate = reader('Frigate gate', 'gate')
    reader('Other camera', 'garden')
    reader('Disabled', 'gate', false)
    const reads = () => ctx.plates.reads({ limit: 50, offset: 0 }).rows
    const before = fake.requestCount.get(OPEN_DOOR) ?? 0
    const lpr = (plate: string, id: string, camera = 'gate') =>
      ha.publishAsync(
        'frigate/tracked_object_update',
        JSON.stringify({
          type: 'lpr',
          id,
          name: null,
          plate,
          score: 0.95,
          camera,
          timestamp: Date.now() / 1000,
          plate_box: [917, 487, 1029, 529],
        }),
      )

    await lpr('FG123AB', '1607123955.475377-aaaaaa')
    await waitFor(() => (fake.requestCount.get(OPEN_DOOR) ?? 0) === before + 1)
    expect(reads()[0]).toMatchObject({
      readerId: gate.id,
      plate: 'FG123AB',
      personId,
      outcome: 'granted',
      opened: true,
    })
    // the same vehicle again, on both topics: ignored
    await lpr('FG123AB', '1607123955.475377-aaaaaa')
    await ha.publishAsync(
      'frigate/events',
      JSON.stringify({
        type: 'update',
        before: { id: '1607123955.475377-aaaaaa', camera: 'gate', recognized_license_plate: null },
        after: {
          id: '1607123955.475377-aaaaaa',
          camera: 'gate',
          label: 'car',
          sub_label: ['Mario', 0.79],
          recognized_license_plate: ['FG-123AB', 0.93],
          recognized_license_plate_score: 0.93,
        },
      }),
    )
    // other cameras, other objects without the reader, other message types: nothing
    await lpr('FG123AB', 'x-1', 'driveway')
    await ha.publishAsync('frigate/tracked_object_update', JSON.stringify({ type: 'face', camera: 'gate', id: 'f' }))
    await ha.publishAsync('frigate/events', 'not json')
    // a new vehicle seen only on frigate/events: an unknown plate, recorded and refused
    await ha.publishAsync(
      'frigate/events',
      JSON.stringify({
        type: 'new',
        after: { id: 'v2', camera: 'gate', label: 'car', recognized_license_plate: ['ZZ·999ZZ', 0.92] },
      }),
    )
    await waitFor(() => reads().some((r) => r.plate === 'ZZ999ZZ'))
    await new Promise((r) => setTimeout(r, 300))
    const all = reads().filter((r) => r.plate === 'FG123AB' || r.plate === 'ZZ999ZZ')
    expect(all.map((r) => [r.plate, r.readerName, r.outcome])).toEqual([
      ['ZZ999ZZ', 'Frigate gate', 'unknown'],
      ['FG123AB', 'Frigate gate', 'granted'],
    ])
    expect(fake.requestCount.get(OPEN_DOOR) ?? 0).toBe(before + 1)
    expect(ctx.mqtt!.status()).toMatchObject({ frigateTopic: 'frigate' })
  })

  it('ignores commands for a deactivated door', async () => {
    const before = fake.requestCount.get(OPEN_DOOR) ?? 0
    await ha.publishAsync(`uhd/${SERIAL}/door/3/open`, 'OPEN')
    await new Promise((r) => setTimeout(r, 300))
    expect(fake.requestCount.get(OPEN_DOOR) ?? 0).toBe(before)
    // and no mode select for it
    expect(seen.get(configTopic('select', 'door3_mode'))).toBe('')
    await ha.publishAsync(`uhd/${SERIAL}/door/3/mode/set`, 'normally_open')
    await new Promise((r) => setTimeout(r, 300))
    expect(fake.doors[2]!.mode).toBe(3)
  })

  it('marks the controller unavailable when it goes offline', async () => {
    fake.offline = true
    await ctx.health.check(controllerId)
    await waitFor(() => seen.get(`uhd/${SERIAL}/availability`) === 'offline')
    fake.offline = false
  })

  it('reports itself offline when it stops', async () => {
    await ctx.mqtt!.stop()
    await waitFor(() => seen.get('uhd/status') === 'offline')
  })
})
