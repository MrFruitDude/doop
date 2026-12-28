import { env } from '../env.ts'
import nodemailer from 'nodemailer'
import type { Transporter } from 'nodemailer'

/**
 * Outbound email over SMTP (works with any provider — Resend, Postmark, SES,
 * a local relay). Entirely optional: with SMTP_HOST unset, emails are printed
 * to the server log instead, so verification and password-reset links remain
 * usable in development and small self-hosts without an email provider.
 */

/* a launched team server sends through its launch host, authenticated as its sign-in relay client
   (.context/reference/launch.md): no SMTP of its own to set up */
const relay =
  env.DOOP_MAIL_RELAY === 'launch' && env.OIDC_ISSUER && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET
    ? {
        url: `${env.OIDC_ISSUER.replace(/\/+$/, '')}/api/launch/relay/mail`,
        id: env.OIDC_CLIENT_ID,
        secret: env.OIDC_CLIENT_SECRET,
      }
    : null

export const mailerConfigured = !!env.SMTP_HOST || !!relay

let transport: Transporter | null = null
if (mailerConfigured) {
  transport = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT,
    /* 465 = implicit TLS; anything else negotiates STARTTLS */
    secure: env.SMTP_SECURE || env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
    /* unset, nodemailer sends the machine's hostname (a container id in Docker) */
    name: env.SMTP_HELO_NAME,
  })
}

interface Mail {
  to: string
  subject: string
  text: string
  replyTo?: string
  /** a display name for EMAIL_FROM's address, for mail sent on a team's behalf ("FrontlineIQ on Doop") */
  fromName?: string
}

/** EMAIL_FROM's address under another display name. */
export function fromWithName(from: string, name: string): string {
  const address = /<([^>]+)>/.exec(from)?.[1] ?? from.trim()
  return `"${name.replace(/["\\\r\n]/g, '')}" <${address}>`
}

/* for tests only (DOOP_TEST_HOOKS): every mail, sent or logged, for GET /test/mail (never in production) */
const testOutbox: Mail[] = []

export function mailSentTo(address: string): Mail[] {
  return testOutbox.filter((mail) => mail.to === address)
}

export async function sendMail(opts: Mail) {
  if (env.DOOP_TEST_HOOKS) testOutbox.push(opts)
  if (relay && !transport) {
    const basic = Buffer.from(`${encodeURIComponent(relay.id)}:${encodeURIComponent(relay.secret)}`).toString('base64')
    const res = await fetch(relay.url, {
      method: 'POST',
      headers: { authorization: `Basic ${basic}`, 'content-type': 'application/json' },
      body: JSON.stringify({ to: opts.to, subject: opts.subject, text: opts.text, replyTo: opts.replyTo }),
      signal: AbortSignal.timeout(20_000),
    })
    if (!res.ok) throw new Error(`the launch host did not send the mail (${res.status})`)
    return
  }
  if (!transport) {
    console.log(
      `[mail] SMTP not configured — logging instead\n  to: ${opts.to}\n  subject: ${opts.subject}\n  ${opts.text.replace(/\n/g, '\n  ')}`,
    )
    return
  }
  await transport.sendMail({
    from: opts.fromName ? fromWithName(env.EMAIL_FROM, opts.fromName) : env.EMAIL_FROM,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
    replyTo: opts.replyTo,
  })
}
