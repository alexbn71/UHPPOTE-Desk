/** Time allowed to a camera for a still image. */
export const SNAPSHOT_TIMEOUT_MS = 4000
/** Larger images are refused. */
export const MAX_SNAPSHOT_BYTES = 5 * 1024 * 1024

export class SnapshotError extends Error {
  constructor(
    /** 'invalidUrl' | 'unreachable' | 'httpStatus' | 'notImage' | 'tooLarge' | 'empty' */
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

/**
 * Fetch request for a camera address. A user name and password in the address (`http://user:pass@host/…`) become
 * a Basic authorisation header: fetch refuses credentials in the URL.
 */
export function snapshotRequest(url: string): { url: string; headers: Record<string, string> } {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    throw new SnapshotError('invalidUrl', `invalid address: ${url}`)
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new SnapshotError('invalidUrl', `not http(s): ${url}`)
  const headers: Record<string, string> = {}
  if (u.username || u.password) {
    const user = decodeURIComponent(u.username)
    const pass = decodeURIComponent(u.password)
    headers.Authorization = `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
    u.username = ''
    u.password = ''
  }
  return { url: u.toString(), headers }
}

/** The address with its password hidden, for logs and the audit log. */
export function maskUrl(url: string): string {
  try {
    const u = new URL(url)
    if (!u.password) return url
    u.password = '***'
    return u.toString()
  } catch {
    return url
  }
}

/** A still image from a camera; throws a SnapshotError when there is none. */
export async function fetchSnapshot(url: string, timeoutMs = SNAPSHOT_TIMEOUT_MS): Promise<Buffer> {
  const req = snapshotRequest(url)
  let res: Response
  try {
    res = await fetch(req.url, { headers: req.headers, signal: AbortSignal.timeout(timeoutMs) })
  } catch (err) {
    throw new SnapshotError('unreachable', (err as Error).message)
  }
  if (!res.ok) throw new SnapshotError('httpStatus', `HTTP ${res.status}`)
  const type = res.headers.get('content-type') ?? ''
  if (!type.startsWith('image/')) throw new SnapshotError('notImage', `content type "${type}"`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length === 0) throw new SnapshotError('empty', 'empty image')
  if (buf.length > MAX_SNAPSHOT_BYTES) throw new SnapshotError('tooLarge', `${buf.length} bytes`)
  return buf
}
