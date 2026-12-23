import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readVendorDb, VendorDbError } from '../../src/services/vendorDb.js'

const FIXTURE = path.join(import.meta.dirname, '../fixtures/original-software.mdb')

describe('original software database (.mdb)', () => {
  it('reads people, departments, controllers, doors and time profile names', async () => {
    const db = await readVendorDb(fs.readFileSync(FIXTURE))
    expect(db.controllers).toEqual([423187770])
    expect(db.people).toHaveLength(4)
    expect(db.people[0]).toEqual({
      id: 1,
      code: '101', // padded with spaces in the file
      name: 'Rossi Mario',
      card: 10058400,
      department: 'Produzione',
      from: '2026-01-01',
      to: '2099-12-31',
      pin: 0,
    })
    expect(db.people[1]).toMatchObject({
      code: '102',
      department: 'Uffici\\Amministrazione',
      pin: 1234,
      to: '2030-06-30',
    })
    expect(db.people[3]).toMatchObject({ code: '104', card: null, department: null })
    expect(db.doors).toContainEqual({ controllerSerial: 423187770, door: 2, name: 'Magazzino' })
    expect(db.profileNames.get(2)).toBe('Orario giornaliero')
  })

  it('rejects files that are not a database of the original software', async () => {
    await expect(readVendorDb(Buffer.from('not an access file'))).rejects.toMatchObject({
      code: 'importFileUnreadable',
    })
    await expect(readVendorDb(Buffer.from('x'))).rejects.toBeInstanceOf(VendorDbError)
  })
})
