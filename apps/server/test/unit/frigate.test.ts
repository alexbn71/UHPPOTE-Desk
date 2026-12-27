import { describe, expect, it } from 'vitest'
import { frigatePlate } from '../../src/services/frigate.js'

const buf = (v: unknown) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v))

describe('frigatePlate', () => {
  it('reads the lpr messages of tracked_object_update', () => {
    expect(
      frigatePlate(
        'tracked_object_update',
        buf({ type: 'lpr', id: '1607.47-mx', name: null, plate: ' 123ABC ', score: 0.95, camera: 'driveway_cam' }),
      ),
    ).toEqual({ camera: 'driveway_cam', plate: '123ABC', objectId: '1607.47-mx' })
    expect(frigatePlate('tracked_object_update', buf({ type: 'face', camera: 'c', name: 'x' }))).toBeNull()
    expect(frigatePlate('tracked_object_update', buf({ type: 'lpr', camera: 'c', plate: '' }))).toBeNull()
  })

  it('reads recognized_license_plate from the after object of events', () => {
    expect(
      frigatePlate(
        'events',
        buf({
          type: 'update',
          before: { recognized_license_plate: 'OLD' },
          after: { id: 'a1', camera: 'gate', recognized_license_plate: 'AB12345', sub_label: ['John', 0.8] },
        }),
      ),
    ).toEqual({ camera: 'gate', plate: 'AB12345', objectId: 'a1' })
    // Frigate 0.18: plate and score
    expect(
      frigatePlate(
        'events',
        buf({ type: 'update', after: { id: 'a2', camera: 'gate', recognized_license_plate: ['EB-846TR', 0.94] } }),
      ),
    ).toEqual({ camera: 'gate', plate: 'EB-846TR', objectId: 'a2' })
    expect(frigatePlate('events', buf({ type: 'new', after: { id: 'a', camera: 'gate', label: 'car' } }))).toBeNull()
    expect(frigatePlate('events', buf({ type: 'new', after: { recognized_license_plate: null } }))).toBeNull()
  })

  it('ignores what is not a JSON object', () => {
    expect(frigatePlate('events', buf('not json'))).toBeNull()
    expect(frigatePlate('events', buf('42'))).toBeNull()
    expect(frigatePlate('tracked_object_update', buf('null'))).toBeNull()
  })
})
