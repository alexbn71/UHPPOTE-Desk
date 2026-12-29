import { describe, expect, it } from 'vitest'
import { nearDoor } from '../../src/services/guests.js'
import { distanceMetres, isLocalAddress, isLocalRequest } from '../../src/util/net.js'

describe('isLocalAddress', () => {
  it('private, loopback and link-local addresses, IPv4 and IPv6', () => {
    for (const a of ['10.1.2.3', '172.16.0.1', '172.31.255.254', '192.168.178.41', '127.0.0.1', '169.254.1.1'])
      expect(isLocalAddress(a), a).toBe(true)
    for (const a of ['::1', 'fd12:3456::1', 'fe80::1', '::ffff:192.168.1.5', '[fd00::5]'])
      expect(isLocalAddress(a), a).toBe(true)
    for (const a of ['8.8.8.8', '172.32.0.1', '172.15.255.255', '100.64.0.1', '2a01:4f8::1', '::ffff:8.8.8.8', 'x', ''])
      expect(isLocalAddress(a), a).toBe(false)
  })
})

describe('isLocalRequest', () => {
  it('the peer and every forwarded address must be local', () => {
    expect(isLocalRequest('192.168.1.2', {})).toBe(true)
    expect(isLocalRequest('8.8.8.8', {})).toBe(false)
    expect(isLocalRequest(undefined, {})).toBe(false)
    // a remote client sending the header itself
    expect(isLocalRequest('8.8.8.8', { 'x-forwarded-for': '192.168.1.5' })).toBe(false)
    // a local proxy forwarding a remote client (the client may have added a local address in front)
    expect(isLocalRequest('192.168.1.2', { 'x-forwarded-for': '192.168.1.9, 8.8.8.8' })).toBe(false)
    expect(isLocalRequest('192.168.1.2', { 'x-real-ip': '8.8.8.8' })).toBe(false)
    // a local proxy forwarding a local client
    expect(isLocalRequest('172.17.0.1', { 'x-forwarded-for': '192.168.1.9:51234', 'x-real-ip': '192.168.1.9' })).toBe(
      true,
    )
    expect(isLocalRequest('::ffff:10.0.0.2', { 'x-forwarded-for': ['10.0.0.9', 'fd00::2'] })).toBe(true)
  })
})

describe('distance from the door', () => {
  it('haversine distance in metres', () => {
    // 0.001 degrees of latitude ≈ 111 m
    expect(Math.round(distanceMetres({ lat: 45, lon: 9 }, { lat: 45.001, lon: 9 }))).toBe(111)
    expect(distanceMetres({ lat: 45, lon: 9 }, { lat: 45, lon: 9 })).toBe(0)
  })

  it('the accuracy of the phone counts, up to the radius', () => {
    const door = { lat: 45, lon: 9, radius: 50 }
    expect(nearDoor(door, { lat: 45.0004, lon: 9, accuracy: 5 })).toMatchObject({ ok: true, distance: 44 })
    expect(nearDoor(door, { lat: 45.0008, lon: 9, accuracy: 5 }).ok).toBe(false)
    expect(nearDoor(door, { lat: 45.0008, lon: 9, accuracy: 50 }).ok).toBe(true)
    expect(nearDoor(door, { lat: 45.0012, lon: 9, accuracy: 5000 }).ok).toBe(false)
  })
})
