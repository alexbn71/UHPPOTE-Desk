import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import QRCode from 'qrcode'
import { z } from 'zod'
import {
  doorGuestRulesSchema,
  guestOpenSchema,
  guestPassInputSchema,
  guestViewQuery,
  guestTokenParam,
  idParam,
  type DoorGuestTagDto,
  type GuestLinkDto,
  type GuestPassDto,
} from '@uhppote-desk/shared'
import { HttpError, requireRole, type SessionUser } from '../auth/auth.js'
import type { AppContext } from '../context.js'
import { newGuestToken } from '../services/guests.js'
import { isLocalRequest } from '../util/net.js'
import { canOpenDoor } from './mobile.js'

/** Cookie that identifies the guest's browser, to bind a link to the first phone that uses it. */
export const GUEST_DEVICE_COOKIE = 'uhd_guest'
const GUEST_COOKIE_DAYS = 400

/**
 * Guest passes. Operators manage the passes of the doors they may open themselves; the guest side
 * (`/guest/:token`) needs no login: the secret link is the credential.
 */
export function registerGuestRoutes(app: FastifyInstance, ctx: AppContext): void {
  const operator = { preHandler: requireRole('operator') }
  const admin = { preHandler: requireRole('admin') }

  /** Administrators see every pass; operators those whose doors they may all open. */
  const manageable = (user: SessionUser, p: Pick<GuestPassDto, 'doorIds'>) =>
    user.role === 'admin' || p.doorIds.every((id) => !ctx.controllers.door(id) || canOpenDoor(ctx, user, id))

  const existing = (req: FastifyRequest): GuestPassDto => {
    const { id } = idParam.parse(req.params)
    const p = ctx.guests.get(id)
    if (!p || !manageable(req.user!, p)) throw new HttpError(404, 'notFound')
    return p
  }

  const assertDoors = (user: SessionUser, doorIds: number[]) => {
    for (const id of doorIds) {
      if (!ctx.controllers.door(id)) throw new HttpError(404, 'doorNotFound')
      if (!canOpenDoor(ctx, user, id)) throw new HttpError(403, 'doorForbidden')
    }
  }

  /** Address of the link (or of a door's tag): PUBLIC_URL, otherwise the page the operator is using. */
  const linkOf = (req: FastifyRequest, token: string, prefix = '/g/') => {
    const origin = ctx.config.publicUrl ?? req.headers.origin ?? `${req.protocol}://${req.host}`
    return `${origin.replace(/\/+$/, '')}${prefix}${token}`
  }

  /** Audit details: never the PIN. */
  const details = ({ pin, ...rest }: Record<string, unknown>) => ({
    ...rest,
    pin: pin === undefined ? undefined : !!pin,
  })

  app.get('/guests', operator, async (req) => ctx.guests.list().filter((p) => manageable(req.user!, p)))

  const assertPerson = (personId: number | null) => {
    if (personId !== null && !ctx.people.get(personId)) throw new HttpError(404, 'personNotFound')
  }

  app.post('/guests', operator, async (req): Promise<GuestLinkDto> => {
    const b = guestPassInputSchema.parse(req.body)
    assertDoors(req.user!, b.doorIds)
    assertPerson(b.personId)
    const { pass, token } = await ctx.guests.create(b, req.user!.username)
    ctx.audit.log(req.user, 'create-guest', `guest:${pass.id}`, details(b))
    return { pass, token, link: linkOf(req, token) }
  })

  app.put('/guests/:id', operator, async (req) => {
    const p = existing(req)
    const b = guestPassInputSchema.parse(req.body)
    assertDoors(req.user!, b.doorIds)
    assertPerson(b.personId)
    await ctx.guests.update(p.id, b)
    ctx.audit.log(req.user, 'update-guest', `guest:${p.id}`, details(b))
    return ctx.guests.get(p.id)
  })

  app.post('/guests/:id/link', operator, async (req): Promise<GuestLinkDto> => {
    const p = existing(req)
    const token = ctx.guests.newLink(p.id)
    ctx.audit.log(req.user, 'guest-new-link', `guest:${p.id}`, { name: p.name })
    return { pass: ctx.guests.get(p.id)!, token, link: linkOf(req, token) }
  })

  app.post('/guests/:id/unbind', operator, async (req) => {
    const p = existing(req)
    ctx.guests.unbind(p.id)
    ctx.audit.log(req.user, 'guest-unbind', `guest:${p.id}`, { name: p.name })
    return ctx.guests.get(p.id)
  })

  app.post('/guests/:id/revoke', operator, async (req) => {
    const p = existing(req)
    ctx.guests.revoke(p.id)
    ctx.audit.log(req.user, 'revoke-guest', `guest:${p.id}`, { name: p.name })
    return ctx.guests.get(p.id)
  })

  app.delete('/guests/:id', operator, async (req) => {
    const p = existing(req)
    ctx.guests.delete(p.id)
    ctx.audit.log(req.user, 'delete-guest', `guest:${p.id}`, { name: p.name })
    return { ok: true }
  })

  app.get('/guests/:id/opens', operator, async (req) => ctx.guests.opens(existing(req).id))

  // --- where a pass may open a door (administrators) ---------------------------------------------------

  const existingDoor = (req: FastifyRequest) => {
    const { id } = idParam.parse(req.params)
    const door = ctx.controllers.door(id)
    if (!door) throw new HttpError(404, 'doorNotFound')
    return door
  }

  const tagDto = async (req: FastifyRequest, tag: string): Promise<DoorGuestTagDto> => {
    const link = linkOf(req, tag, '/g/tag/')
    const qr = await QRCode.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
    return { tag, link, qr }
  }

  app.put('/doors/:id/guest-rules', admin, async (req) => {
    const door = existingDoor(req)
    const b = doorGuestRulesSchema.parse(req.body)
    ctx.controllers.setDoorGuestRules(door.id, b, newGuestToken)
    ctx.audit.log(req.user, 'update-door-guest-rules', `door:${door.id}`, { name: door.name, ...b })
    return ctx.controllers.door(door.id)
  })

  /** The address to write in the door's tag (NFC or QR code); created at the first request. */
  app.get('/doors/:id/guest-tag', admin, async (req): Promise<DoorGuestTagDto> => {
    const door = existingDoor(req)
    let tag = ctx.controllers.doorGuestTag(door.id)
    if (!tag) {
      tag = newGuestToken()
      ctx.controllers.setDoorGuestTag(door.id, tag)
    }
    return tagDto(req, tag)
  })

  /** A new tag address: the old tags stop working (they have to be written again). */
  app.post('/doors/:id/guest-tag', admin, async (req): Promise<DoorGuestTagDto> => {
    const door = existingDoor(req)
    const tag = newGuestToken()
    ctx.controllers.setDoorGuestTag(door.id, tag)
    ctx.audit.log(req.user, 'door-guest-tag-new', `door:${door.id}`, { name: door.name })
    return tagDto(req, tag)
  })

  // --- the guest side: no login -----------------------------------------------------------------------

  /** The secret of this browser, created on its first visit. */
  const deviceSecret = (req: FastifyRequest, reply: FastifyReply): string => {
    const current = req.cookies[GUEST_DEVICE_COOKIE]
    if (current && /^[A-Za-z0-9_-]{22}$/.test(current)) return current
    const secret = newGuestToken()
    void reply.setCookie(GUEST_DEVICE_COOKIE, secret, {
      path: '/api/guest',
      httpOnly: true,
      sameSite: 'strict',
      secure: ctx.config.secureCookies,
      maxAge: GUEST_COOKIE_DAYS * 86_400,
    })
    return secret
  }

  /** Nothing of the guest side may be cached, nor leak the link through the Referer. */
  const guestHeaders = (reply: FastifyReply) =>
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer')

  /** From the local network: the peer and every proxy on the way (not `req.ip`, which trusts the headers). */
  const local = (req: FastifyRequest) => isLocalRequest(req.socket.remoteAddress, req.headers)

  app.get('/guest/:token', async (req, reply) => {
    guestHeaders(reply)
    const { token } = guestTokenParam.parse(req.params)
    const { tag, lat, lon, accuracy } = guestViewQuery.parse(req.query)
    const location = lat !== undefined && lon !== undefined ? { lat, lon, accuracy: accuracy ?? 0 } : undefined
    return ctx.guests.view(token, deviceSecret(req, reply), req.ip, { local: local(req), tag, location })
  })

  app.post('/guest/:token/doors/:doorId/open', async (req, reply) => {
    guestHeaders(reply)
    const { token, doorId } = guestTokenParam.extend({ doorId: z.coerce.number().int().positive() }).parse(req.params)
    const { pin, tag, location } = guestOpenSchema.parse(req.body ?? {})
    const { pass, door } = await ctx.guests.authorize(token, doorId, deviceSecret(req, reply), pin, req.ip, {
      local: local(req),
      tag,
      location,
    })
    try {
      await ctx.gateway.openDoor(
        { id: null, username: `guest:${pass.name}` },
        { kind: 'guest', name: pass.name, personId: pass.personId, guestPassId: pass.id },
        door,
        'guest-open-door',
        { guest: pass.id },
      )
    } catch (err) {
      ctx.guests.record(pass, door, 'error', req.ip)
      throw err
    }
    ctx.guests.record(pass, door, 'ok', req.ip)
    return { ok: true }
  })
}
