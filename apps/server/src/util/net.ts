import { isIP } from 'node:net'

/** Private, loopback and link-local IPv4 ranges: [first octets, prefix length]. */
const LOCAL_V4: [number[], number][] = [
  [[10], 8],
  [[172, 16], 12],
  [[192, 168], 16],
  [[127], 8],
  [[169, 254], 16],
]

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0)
}

/** An address of a private network (or of this machine): 10/8, 172.16/12, 192.168/16, loopback, link-local, ULA. */
export function isLocalAddress(raw: string): boolean {
  let ip = raw.trim()
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1)
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)
  if (mapped) ip = mapped[1]!
  const kind = isIP(ip)
  if (kind === 4) {
    const n = v4ToInt(ip)
    return LOCAL_V4.some(([octets, bits]) => {
      const base = v4ToInt([...octets, 0, 0, 0, 0].slice(0, 4).join('.'))
      const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
      return (n & mask) >>> 0 === (base & mask) >>> 0
    })
  }
  if (kind === 6) {
    const lower = ip.toLowerCase()
    if (lower === '::1') return true
    const first = parseInt(lower.split(':')[0] || '0', 16)
    // fc00::/7 (unique local), fe80::/10 (link-local)
    return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80
  }
  return false
}

/**
 * Does a request come from the local network? The direct peer and every address a proxy added on the way
 * (X-Forwarded-For, X-Real-IP) must be local: a client cannot pass for a local one by sending these headers
 * itself, because a proxy appends the real address and a direct connection shows its own.
 */
export function isLocalRequest(
  peer: string | undefined,
  headers: Record<string, string | string[] | undefined>,
): boolean {
  if (!peer || !isLocalAddress(peer)) return false
  const values = (name: string) => {
    const h = headers[name]
    return (Array.isArray(h) ? h : h ? [h] : []).flatMap((v) => v.split(','))
  }
  return [...values('x-forwarded-for'), ...values('x-real-ip')]
    .map((a) => a.trim())
    .filter((a) => a !== '')
    .every((a) => isLocalAddress(/^\d+\.\d+\.\d+\.\d+:\d+$/.test(a) ? a.replace(/:\d+$/, '') : a))
}

/** Distance in metres between two points (haversine). */
export function distanceMetres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLon = rad(b.lon - a.lon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)))
}
