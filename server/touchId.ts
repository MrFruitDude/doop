import { createHash } from 'node:crypto'
import { and, count, desc, eq } from 'drizzle-orm'
import type { Express, Request, Response } from 'express'
import { serializeSignedCookie } from 'better-call'
import { nanoid } from 'nanoid'
import {
  MAX_TOUCH_ID_DEVICE_NAME,
  TOUCH_ID_ENROLL_PATH,
  TOUCH_ID_FORGET_PATH,
  TOUCH_ID_SECRET_PREFIX,
  TOUCH_ID_SIGN_IN_PATH,
  TOUCH_ID_TICKET_PATH,
  signInTarget,
  type TouchIdDevice,
} from '../shared/touchId.ts'
import { auth, clientAddress, isBanned } from './auth.ts'
import { db } from './db/index.ts'
import { touchIdDevices } from './db/schema.ts'
import { rememberPending, takePending } from './editorConnect.ts'
import { rateLimiter } from './rateLimit.ts'

/**
 * Touch ID sign-in on the desktop app (shared/touchId.ts has the flow).
 *
 * Turning it on: the signed-in page asks for an enrollment ticket and hands it to the
 * shell, which checks Touch ID and trades the ticket for a device secret it keeps in its
 * own keychain item. Signing in: the shell checks Touch ID, trades the secret for a sign-in
 * ticket, and the page opens the sign-in path with it. Tickets are single use, last a
 * minute and live in this process's memory, like the editor's and the CLI's codes.
 */

const TICKET_TTL_MS = 60_000
/** Macs per account: a ceiling against unbounded growth. */
const MAX_DEVICES = 10

interface EnrollTicket {
  userId: string
  expires: number
}

interface SignInTicket {
  userId: string
  deviceId: string
  expires: number
}

const enrollTickets = new Map<string, EnrollTicket>()
const signInTickets = new Map<string, SignInTicket>()

/** Sign-in tickets per address and per device: a stolen secret is still one account,
 *  but a guessing client should not get to hammer the hash lookup. */
const byAddress = rateLimiter({ limit: 30, windowMs: 10 * 60_000 })
const byDevice = rateLimiter({ limit: 10, windowMs: 10 * 60_000 })

const publicColumns = {
  id: touchIdDevices.id,
  name: touchIdDevices.name,
  createdAt: touchIdDevices.createdAt,
  lastUsedAt: touchIdDevices.lastUsedAt,
}

function hash(secret: string): string {
  return createHash('sha256').update(secret).digest('hex')
}

function bearer(req: Request): string {
  const header = req.get('authorization') ?? ''
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
}

function deviceName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
  return name.slice(0, MAX_TOUCH_ID_DEVICE_NAME) || 'Mac'
}

/** The device a secret belongs to, or null. */
async function deviceFor(secret: string) {
  if (!secret.startsWith(TOUCH_ID_SECRET_PREFIX) || secret.length > 100) return null
  const [device] = await db
    .select({ id: touchIdDevices.id, userId: touchIdDevices.userId })
    .from(touchIdDevices)
    .where(eq(touchIdDevices.secretHash, hash(secret)))
  return device ?? null
}

/** A new device for `userId`, or null at MAX_DEVICES. */
async function addDevice(userId: string, name: string): Promise<{ id: string; secret: string } | null> {
  const [{ total } = { total: 0 }] = await db
    .select({ total: count() })
    .from(touchIdDevices)
    .where(eq(touchIdDevices.userId, userId))
  if (total >= MAX_DEVICES) return null
  const secret = TOUCH_ID_SECRET_PREFIX + nanoid(43)
  const id = nanoid(10)
  await db.insert(touchIdDevices).values({ id, userId, name, secretHash: hash(secret), createdAt: Date.now() })
  return { id, secret }
}

function listTouchIdDevices(userId: string): Promise<TouchIdDevice[]> {
  return db
    .select(publicColumns)
    .from(touchIdDevices)
    .where(eq(touchIdDevices.userId, userId))
    .orderBy(desc(touchIdDevices.createdAt))
}

async function deleteTouchIdDevice(userId: string, id: string): Promise<boolean> {
  const gone = await db
    .delete(touchIdDevices)
    .where(and(eq(touchIdDevices.id, id), eq(touchIdDevices.userId, userId)))
    .returning({ id: touchIdDevices.id })
  return gone.length > 0
}

/** Account deletion (server/accountDeletion.ts). */
export async function dropTouchIdDevices(userId: string): Promise<void> {
  await db.delete(touchIdDevices).where(eq(touchIdDevices.userId, userId))
}

/** A fresh session for `userId`, as the cookie better-auth itself would set for it. */
async function sessionCookie(req: Request, userId: string): Promise<string> {
  const ctx = await auth.$context
  const session = await ctx.internalAdapter.createSession(userId, false, {
    userAgent: req.get('user-agent') ?? null,
    ipAddress: clientAddress(req),
  })
  const { name, attributes } = ctx.authCookies.sessionToken
  return serializeSignedCookie(name, session.token, ctx.secret, attributes)
}

/** Routes the session gate must not cover: the shell calls them with the device secret. */
export function mountTouchIdPublicRoutes(app: Express): void {
  app.post(TOUCH_ID_ENROLL_PATH, async (req: Request, res: Response) => {
    const entry = takePending(enrollTickets, req.body?.ticket)
    if (!entry) return res.status(400).json({ error: 'this set-up expired — turn Touch ID on again in Settings' })
    if (await isBanned(entry.userId)) return res.status(403).json({ error: 'account suspended' })
    const device = await addDevice(entry.userId, deviceName(req.body?.name))
    if (!device)
      return res.status(409).json({ error: `Touch ID is on for ${MAX_DEVICES} Macs already — remove one in Settings` })
    res.json(device)
  })

  app.post(TOUCH_ID_TICKET_PATH, async (req: Request, res: Response) => {
    /* an address only where one was resolved (AUTH_IP_HEADERS): unresolved callers do not share one bucket */
    const address = clientAddress(req)
    if (address && !byAddress.take(address))
      return res.status(429).json({ error: 'too many sign-ins — wait a few minutes' })
    const device = await deviceFor(bearer(req))
    if (!device) return res.status(401).json({ error: 'Touch ID sign-in was turned off for this Mac' })
    if (!byDevice.take(device.id)) return res.status(429).json({ error: 'too many sign-ins — wait a few minutes' })
    if (await isBanned(device.userId)) return res.status(403).json({ error: 'account suspended' })
    const ticket = rememberPending(signInTickets, {
      userId: device.userId,
      deviceId: device.id,
      expires: Date.now() + TICKET_TTL_MS,
    })
    await db.update(touchIdDevices).set({ lastUsedAt: Date.now() }).where(eq(touchIdDevices.id, device.id))
    res.json({ ticket })
  })

  app.get(TOUCH_ID_SIGN_IN_PATH, async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store')
    const to = signInTarget(req.query.to)
    /* a page of this server opens it; a link from another site would sign that browser in */
    if (req.get('sec-fetch-site') !== 'same-origin') return res.redirect(to)
    const entry = takePending(signInTickets, req.query.ticket)
    if (!entry || (await isBanned(entry.userId))) return res.redirect(to)
    res.setHeader('Set-Cookie', await sessionCookie(req, entry.userId))
    res.redirect(to)
  })

  app.post(TOUCH_ID_FORGET_PATH, async (req: Request, res: Response) => {
    const device = await deviceFor(bearer(req))
    if (device) await deleteTouchIdDevice(device.userId, device.id)
    res.status(204).end()
  })
}

/** Behind the session gate: the signed-in person's Macs. */
export function mountTouchIdSessionRoutes(app: Express): void {
  app.post('/api/touch-id/enroll-ticket', (req: Request, res: Response) => {
    const ticket = rememberPending(enrollTickets, { userId: req.user!.id, expires: Date.now() + TICKET_TTL_MS })
    res.json({ ticket })
  })

  app.get('/api/touch-id/devices', async (req: Request, res: Response) => {
    res.json({ devices: await listTouchIdDevices(req.user!.id) })
  })

  app.delete('/api/touch-id/devices/:id', async (req: Request, res: Response) => {
    const gone = await deleteTouchIdDevice(req.user!.id, String(req.params.id))
    res.status(gone ? 204 : 404).end()
  })
}
