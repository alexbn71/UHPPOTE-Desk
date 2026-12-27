import { describe, expect, it } from 'vitest'
import { maskUrl, snapshotRequest, SnapshotError } from '../../src/util/snapshot.js'

describe('camera addresses', () => {
  it('turn a user and password into Basic authorisation', () => {
    const r = snapshotRequest('http://admin:p%40ss@192.168.1.20:5000/api/gate/latest.jpg?h=720')
    expect(r.url).toBe('http://192.168.1.20:5000/api/gate/latest.jpg?h=720')
    expect(r.headers.Authorization).toBe(`Basic ${Buffer.from('admin:p@ss').toString('base64')}`)
    expect(snapshotRequest('https://cam/x.jpg').headers).toEqual({})
  })

  it('refuse what is not http(s)', () => {
    expect(() => snapshotRequest('ftp://cam/x.jpg')).toThrow(SnapshotError)
    expect(() => snapshotRequest('not an address')).toThrow(SnapshotError)
  })

  it('hide the password in logs', () => {
    expect(maskUrl('http://admin:secret@cam/x.jpg')).toBe('http://admin:***@cam/x.jpg')
    expect(maskUrl('http://cam/x.jpg')).toBe('http://cam/x.jpg')
  })
})
