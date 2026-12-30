import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { navigate } from '../lib/navigate'
import { ApiError, call } from '../lib/api'
import { urlOf } from '../lib/apiUrl'
import type { RouteBody } from '../../shared/api'
import { authClient } from '../lib/auth'
import { cn } from '@/lib/utils'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Switch } from '../components/ui/switch'
import { Segmented, SegmentedItem } from '../components/ui/segmented'
import { Pressable } from '../components/ui/pressable'
import { CodeBlock } from '../components/ui/code-block'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { BrandMark } from '../components/ui/brand-mark'
import { DoopMark } from '../components/Logo'
import {
  AlertIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  DesktopIcon,
  DownloadIcon,
  ServerIcon,
  UsersIcon,
} from '../components/ui/icons'
import {
  companyDomain,
  type InviteMode,
  type LaunchConfig,
  type LaunchStep,
  type LaunchTarget,
  type LaunchView,
  type TargetInfo,
} from '../../shared/launch'

/**
 * Launch a team server (.context/reference/launch.md): six screens, in the order of the canvas
 * "Launch a team server · onboarding sketch". Only on a launch host. Draft launches keep their screen in
 * `?step=`; a launch that has started shows Launching, then Ready.
 */

const GOOGLE_CLOUD_SCOPE = 'https://www.googleapis.com/auth/cloud-platform'
const GMAIL_SEND_SCOPE = 'https://www.googleapis.com/auth/gmail.send'

type DraftStep = 'host' | 'address' | 'signin'
const STEP_ORDER = ['team', 'host', 'address', 'signin', 'launch'] as const

const TARGET_NAMES: Record<LaunchTarget, string> = {
  computer: 'This computer',
  gcp: 'Google Cloud',
  aws: 'AWS',
  cloudflare: 'Cloudflare',
  railway: 'Railway',
  server: 'Your own server',
}

const STEP_LABELS: Record<LaunchStep['id'], (target: LaunchTarget | null) => string> = {
  server: (target) =>
    target === 'gcp'
      ? 'Server in your Google Cloud'
      : target === 'aws'
        ? 'Server in your AWS account'
        : target === 'railway'
          ? 'Server on Railway'
          : 'Server running',
  backups: () => 'Nightly backups',
  address: () => 'Your address',
  signin: () => 'Google sign-in',
  admin: () => 'You as admin',
}

/** A launch route's answer; a refusal becomes an Error with its text, and `needs` when it names a sign-in. */
async function launchApi<T>(send: Promise<T>): Promise<T> {
  try {
    return await send
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    const body = error.body as { error?: string; needs?: string }
    throw Object.assign(new Error(body.error ?? `Something went wrong (${error.status})`), { needs: body.needs })
  }
}

function TargetLogo({ id }: { id: LaunchTarget }) {
  if (id === 'computer') return <DesktopIcon size={28} />
  if (id === 'server') return <ServerIcon size={28} />
  const file = { gcp: 'google-cloud', aws: 'aws', cloudflare: 'cloudflare-icon', railway: 'railway' }[id]
  return <img src={`/icons/iconify/logos/${file}.svg`} alt="" className="size-7 object-contain" />
}

/* ---------------------------------------------------------------- */
/* the frame every screen shares                                    */
/* ---------------------------------------------------------------- */

function Shell({
  step,
  children,
  onCancel,
  wide = false,
}: {
  step: (typeof STEP_ORDER)[number] | null
  children: ReactNode
  onCancel?: () => void
  /** the hosting screen's three columns of tiles */
  wide?: boolean
}) {
  const at = step ? STEP_ORDER.indexOf(step) : -1
  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="grid h-14 grid-cols-[1fr_auto_1fr] items-center px-6">
        <DoopMark size={20} className="text-ink" />
        {step ? (
          <ol className="flex gap-1" aria-label={`Step ${at + 1} of ${STEP_ORDER.length}`}>
            {STEP_ORDER.map((id, i) => (
              <li
                key={id}
                className={cn('h-1 w-7 rounded-full', i < at ? 'bg-ink' : i === at ? 'bg-brand' : 'bg-line')}
              />
            ))}
          </ol>
        ) : (
          <span />
        )}
        <div className="justify-self-end">
          {onCancel && (
            <Button variant="bare" size="sm" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </header>
      <main
        className={cn(
          'mx-auto flex w-full flex-col gap-6 px-4 pt-16 pb-16 sm:pt-24',
          wide ? 'max-w-[760px]' : 'max-w-[560px]',
        )}
      >
        {children}
      </main>
    </div>
  )
}

function Title({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-6 flex items-baseline justify-between gap-4">
      <h1 className="text-title font-semibold tracking-tight">{children}</h1>
      {aside}
    </div>
  )
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-6 flex items-center justify-end gap-2">{children}</div>
}

function Problem({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="flex items-start gap-2 text-body text-accent-ink">
      <AlertIcon size={16} className="mt-0.5 flex-none" />
      {message}
    </p>
  )
}

/* ---------------------------------------------------------------- */
/* 1 · Team                                                         */
/* ---------------------------------------------------------------- */

function TeamScreen({ email, onCreated }: { email: string; onCreated: (launch: LaunchView) => void }) {
  const [name, setName] = useState('')
  const domain = companyDomain(email)
  const [joinByDomain, setJoinByDomain] = useState(!!domain)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = async () => {
    setBusy(true)
    setError(null)
    try {
      const launch = await launchApi(call('POST /api/launch', { body: { teamName: name } }))
      onCreated(await launchApi(call('PATCH /api/launch/:id', { id: launch.id, body: { joinByDomain } })))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  return (
    <Shell step="team" onCancel={() => navigate('/')}>
      <Title>Name your team</Title>
      <label className="flex flex-col gap-1.5">
        <span className="text-label font-medium">Team name</span>
        <Input
          variant="well"
          inputSize="lg"
          autoFocus
          value={name}
          maxLength={60}
          placeholder="FrontlineIQ"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && void create()}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="text-label font-medium">Admin</span>
        <div className="flex h-11 items-center gap-2.5 rounded-pill border border-line bg-paper px-3 text-copy">
          <BrandMark brand="google" size={16} />
          <span className="truncate">{email}</span>
        </div>
      </div>
      {domain && (
        <label className="flex items-center justify-between gap-3 text-copy">
          <span>Anyone at {domain} can join</span>
          <Switch checked={joinByDomain} onCheckedChange={setJoinByDomain} />
        </label>
      )}
      <Problem message={error} />
      <Actions>
        <Button variant="primary" size="lg" disabled={!name.trim() || busy} onClick={() => void create()}>
          Continue
        </Button>
      </Actions>
    </Shell>
  )
}

/* ---------------------------------------------------------------- */
/* 2 · Where it runs                                                */
/* ---------------------------------------------------------------- */

function Tile({ info, selected, onPick }: { info: TargetInfo; selected: boolean; onPick: () => void }) {
  const why = info.id === 'cloudflare' ? "Cloudflare's containers forget their disk on restart" : 'Not set up here yet'
  return (
    <Pressable
      disabled={info.unavailable}
      title={info.unavailable ? why : undefined}
      onClick={onPick}
      aria-pressed={selected}
      className={cn(
        'flex flex-col items-start gap-3 rounded-card bg-surface p-4.5 shadow-ring',
        selected && 'ring-2 ring-brand',
        info.unavailable && 'cursor-not-allowed opacity-45',
      )}
    >
      <TargetLogo id={info.id} />
      <span className="text-lead font-medium">{TARGET_NAMES[info.id]}</span>
      <span className="flex gap-1.5">
        {[info.cost, info.unavailable ? 'Soon' : info.time].map((fact) => (
          <span key={fact} className="whitespace-nowrap rounded-tag bg-sub px-2 py-0.5 text-label text-ink-soft">
            {fact}
          </span>
        ))}
      </span>
    </Pressable>
  )
}

function HostScreen({
  launch,
  config,
  update,
  onBack,
  onNext,
}: {
  launch: LaunchView
  config: LaunchConfig
  update: (patch: Record<string, unknown>) => Promise<void>
  onBack: () => void
  onNext: () => void
}) {
  const target = config.targets.find((t) => t.id === launch.target) ?? null
  const needsSignIn = !!target && (target.access === 'google' || target.access === 'railway')
  /* who the target's sign-in belongs to, read again after the person comes back from it, per target */
  const key = `${launch.id}:${target?.id ?? ''}`
  const [read, setRead] = useState<{ key: string; account: string | null } | null>(null)
  useEffect(() => {
    if (!needsSignIn) return
    let gone = false
    launchApi(call('GET /api/launch/:id/access', { id: launch.id }))
      .then((access) => !gone && setRead({ key, account: access.account }))
      .catch(() => !gone && setRead({ key, account: null }))
    return () => {
      gone = true
    }
  }, [launch.id, key, needsSignIn])
  const checking = needsSignIn && read?.key !== key
  const account = read?.key === key ? read.account : launch.targetAccount
  const signIn = () => {
    if (target?.access === 'google')
      void authClient.linkSocial({
        provider: 'google',
        scopes: [GOOGLE_CLOUD_SCOPE],
        callbackURL: `/launch/${launch.id}?step=host`,
      })
    else if (target?.access === 'railway')
      window.location.href = urlOf('GET /api/launch/:id/connect', { id: launch.id })
  }
  const ready = !!target && (!needsSignIn || !!account)
  return (
    <Shell step="host" wide onCancel={() => navigate('/launch')}>
      <Title>Where should it run?</Title>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {config.targets.map((info) => (
          <Tile
            key={info.id}
            info={info}
            selected={launch.target === info.id}
            onPick={() => void update({ target: info.id })}
          />
        ))}
      </div>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {needsSignIn &&
          (account ? (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-control bg-surface px-2.5 text-body font-medium shadow-ring">
              {target.access === 'google' ? <BrandMark brand="google" size={14} /> : <TargetLogo id="railway" />}
              {account}
            </span>
          ) : (
            <Button size="bar" onClick={signIn} disabled={checking}>
              {target.access === 'google' ? 'Sign in to Google Cloud' : 'Sign in to Railway'}
            </Button>
          ))}
        {target && target.regions.length > 0 && (
          <Select value={launch.region ?? undefined} onValueChange={(region) => void update({ region })}>
            <SelectTrigger size="sm" aria-label="Region" className="w-auto">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {target.regions.map((region) => (
                <SelectItem key={region.id} value={region.id}>
                  {region.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <span className="flex-1" />
        <Button variant="bare" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" size="lg" disabled={!ready} onClick={onNext}>
          Continue
        </Button>
      </div>
    </Shell>
  )
}

/* ---------------------------------------------------------------- */
/* 3 · Address                                                      */
/* ---------------------------------------------------------------- */

function Option({ on, onPick, children }: { on: boolean; onPick: () => void; children: ReactNode }) {
  return (
    <div className={cn('flex flex-col gap-3 rounded-card bg-surface p-4.5 shadow-ring', on && 'ring-2 ring-brand')}>
      <Pressable focus="ring" onClick={onPick} aria-pressed={on} className="flex items-center gap-3">
        <span
          className={cn(
            'size-4 flex-none rounded-full',
            on ? 'border-[5px] border-brand' : 'border-[1.5px] border-line',
          )}
        />
        {children}
      </Pressable>
    </div>
  )
}

function AddressScreen({
  launch,
  update,
  onBack,
  onNext,
}: {
  launch: LaunchView
  update: (patch: Record<string, unknown>) => Promise<void>
  onBack: () => void
  onNext: () => void
}) {
  const custom = launch.address.kind === 'custom'
  const [hostname, setHostname] = useState(launch.address.kind === 'custom' ? launch.address.hostname : '')
  const [error, setError] = useState<string | null>(null)
  const label = hostname.split('.')[0] || 'doop'
  const next = async () => {
    setError(null)
    try {
      if (custom) await update({ address: { kind: 'custom', hostname } })
      onNext()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <Shell step="address" onCancel={() => navigate('/launch')}>
      <Title>Pick an address</Title>
      <Option on={!custom} onPick={() => void update({ address: { kind: 'shared' } })}>
        <span className="truncate font-mono text-copy">{launch.sharedHost}</span>
      </Option>
      <Option
        on={custom}
        onPick={() => void update({ address: { kind: 'custom', hostname: hostname || 'doop.example.com' } })}
      >
        <span className="text-copy">Your own domain</span>
      </Option>
      {custom && (
        <div className="-mt-2 flex flex-col gap-3 pl-7">
          <Input
            variant="well"
            className="font-mono"
            value={hostname}
            placeholder={`doop.${companyDomain(launch.adminEmail) ?? 'example.com'}`}
            onChange={(e) => setHostname(e.target.value)}
          />
          <div className="flex flex-col gap-1.5 rounded-row bg-sub p-3 text-body">
            <span className="text-ink-soft">Add this record where your domain’s DNS lives:</span>
            <CodeBlock text={`${label}  CNAME  ${launch.sharedHost}`} />
            <span className="flex gap-3 text-ink-soft">
              <a
                className="underline-offset-4 hover:underline"
                href="https://dash.cloudflare.com/"
                target="_blank"
                rel="noreferrer"
              >
                Cloudflare
              </a>
              <a
                className="underline-offset-4 hover:underline"
                href="https://console.aws.amazon.com/route53/v2/hostedzones"
                target="_blank"
                rel="noreferrer"
              >
                Route 53
              </a>
              <a
                className="underline-offset-4 hover:underline"
                href="https://console.cloud.google.com/net-services/dns/zones"
                target="_blank"
                rel="noreferrer"
              >
                Cloud DNS
              </a>
            </span>
          </div>
        </div>
      )}
      <Problem message={error} />
      <Actions>
        <Button variant="bare" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" size="lg" onClick={() => void next()}>
          Continue
        </Button>
      </Actions>
    </Shell>
  )
}

/* ---------------------------------------------------------------- */
/* 4 · Sign-in and invites                                          */
/* ---------------------------------------------------------------- */

function SignInScreen({
  launch,
  config,
  update,
  onBack,
  onLaunched,
}: {
  launch: LaunchView
  config: LaunchConfig
  update: (patch: Record<string, unknown>) => Promise<void>
  onBack: () => void
  onLaunched: (launch: LaunchView) => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const toggle = (key: 'google' | 'microsoft' | 'email', on: boolean) =>
    void update({ signIn: { ...launch.signIn, [key]: on } }).catch((e: unknown) =>
      setError(e instanceof Error ? e.message : String(e)),
    )
  const launchIt = async () => {
    setBusy(true)
    setError(null)
    try {
      onLaunched(await launchApi(call('POST /api/launch/:id/start', { id: launch.id })))
    } catch (e) {
      const needs = (e as { needs?: string }).needs
      /* one more Google consent, then this screen again */
      if (needs === 'gmail' || needs === 'google-cloud') {
        void authClient.linkSocial({
          provider: 'google',
          scopes: [needs === 'gmail' ? GMAIL_SEND_SCOPE : GOOGLE_CLOUD_SCOPE],
          callbackURL: `/launch/${launch.id}?step=signin`,
        })
        return
      }
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }
  const row = (key: 'google' | 'microsoft' | 'email', icon: ReactNode, label: string) => (
    <label key={key} className="flex h-10 items-center gap-3 text-copy">
      {icon}
      <span className="flex-1">{label}</span>
      <Switch checked={launch.signIn[key]} onCheckedChange={(on) => toggle(key, on)} />
    </label>
  )
  return (
    <Shell step="signin" onCancel={() => navigate('/launch')}>
      <Title>Sign-in and invites</Title>
      <section>
        <h2 className="mb-1 text-copy font-semibold">People sign in with</h2>
        {config.signIn.google && row('google', <BrandMark brand="google" size={18} />, 'Google')}
        {config.signIn.microsoft && row('microsoft', <BrandMark brand="microsoft" size={18} />, 'Microsoft')}
        {row('email', <UsersIcon size={18} />, 'Email and password')}
      </section>
      <section>
        <h2 className="mb-2.5 text-copy font-semibold">Invites are sent</h2>
        <Segmented
          value={launch.invites}
          onValueChange={(value) => void update({ invites: value as InviteMode })}
          aria-label="How invites are sent"
        >
          <SegmentedItem value="us" className="flex-1">
            By us
          </SegmentedItem>
          <SegmentedItem value="google" className="flex-1">
            From your Google
          </SegmentedItem>
          <SegmentedItem value="link" className="flex-1">
            As a link
          </SegmentedItem>
        </Segmented>
      </section>
      <Problem message={error} />
      <Actions>
        <Button variant="bare" onClick={onBack}>
          Back
        </Button>
        <Button variant="primary" size="lg" disabled={busy} onClick={() => void launchIt()}>
          Launch {launch.teamName}
        </Button>
      </Actions>
    </Shell>
  )
}

/* ---------------------------------------------------------------- */
/* 5 · Launching                                                    */
/* ---------------------------------------------------------------- */

function StepRow({ step, target }: { step: LaunchStep; target: LaunchTarget | null }) {
  return (
    <div className={cn('flex h-9 items-center gap-2.5 text-body', step.state === 'waiting' && 'text-ink-faint')}>
      <span
        className={cn(
          'grid size-4 flex-none place-items-center rounded-full',
          step.state === 'done' && 'bg-success text-success-ink',
          step.state === 'running' && 'animate-spin border-[1.5px] border-brand/20 border-t-brand',
          step.state === 'waiting' && 'border-[1.5px] border-line',
          step.state === 'failed' && 'bg-accent-ink/10 text-accent-ink',
        )}
      >
        {step.state === 'done' && <CheckIcon size={10} />}
        {step.state === 'failed' && <AlertIcon size={10} />}
      </span>
      <span className={cn('flex-1', step.state === 'running' && 'font-medium')}>{STEP_LABELS[step.id](target)}</span>
      {step.detail && step.state !== 'failed' && (
        <span className="truncate font-mono text-caption text-ink-faint">{step.detail}</span>
      )}
    </div>
  )
}

function LaunchingScreen({ launch, onChange }: { launch: LaunchView; onChange: (launch: LaunchView) => void }) {
  const [busy, setBusy] = useState(false)
  const [windows, setWindows] = useState(() => navigator.userAgent.includes('Windows'))
  const action = launch.action
  const failed = launch.status === 'failed'
  const retry = async () => {
    setBusy(true)
    try {
      onChange(await launchApi(call('POST /api/launch/:id/start', { id: launch.id })))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Shell step="launch">
      <Title>{failed ? `${launch.teamName} did not launch` : `Launching ${launch.teamName}`}</Title>
      {action?.kind === 'command' && (
        <div className="flex flex-col gap-2">
          <span className="text-copy">
            {launch.target === 'computer' ? 'Run this on this computer:' : 'Run this on the server:'}
          </span>
          <CodeBlock text={windows && action.windowsCommand ? action.windowsCommand : action.command} />
          {action.windowsCommand && (
            <Button variant="link" size="inline" className="self-start" onClick={() => setWindows((on) => !on)}>
              {windows ? 'macOS or Linux instead' : 'Windows instead'}
            </Button>
          )}
        </div>
      )}
      {action?.kind === 'link' && (
        <Button variant="brand" size="lg" className="self-start" onClick={() => window.open(action.url, '_blank')}>
          {action.label}
        </Button>
      )}
      <div className="flex flex-col">
        {launch.steps.map((step) => (
          <StepRow key={step.id} step={step} target={launch.target} />
        ))}
      </div>
      {failed && <Problem message={launch.error} />}
      <Actions>
        {failed ? (
          <Button variant="primary" size="lg" disabled={busy} onClick={() => void retry()}>
            Try again
          </Button>
        ) : (
          <Button
            disabled={launch.notify}
            onClick={() =>
              void launchApi(call('PATCH /api/launch/:id', { id: launch.id, body: { notify: true } })).then(onChange)
            }
          >
            {launch.notify ? `We'll email ${launch.adminEmail}` : 'Email me instead'}
          </Button>
        )}
      </Actions>
    </Shell>
  )
}

/* ---------------------------------------------------------------- */
/* 6 · Ready                                                        */
/* ---------------------------------------------------------------- */

function ReadyRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex h-16 items-center gap-3.5 rounded-card bg-surface pr-3 pl-4 shadow-ring">
      {icon}
      <span className="flex-1 text-copy font-medium">{label}</span>
      {children}
    </div>
  )
}

function ReadyScreen({ launch }: { launch: LaunchView }) {
  const [copied, setCopied] = useState(false)
  const copy = () => {
    if (!launch.joinLink) return
    void navigator.clipboard.writeText(launch.joinLink).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <Shell step={null}>
      <h1 className="text-title font-semibold tracking-tight">{launch.teamName} is ready</h1>
      <div className="-mt-3 mb-6 flex items-center justify-between gap-4">
        <span className="truncate font-mono text-copy text-ink-soft">{launch.url.replace('https://', '')}</span>
        <Button variant="primary" size="lg" onClick={() => window.open(launch.url, '_blank')}>
          Open
        </Button>
      </div>
      <ReadyRow icon={<UsersIcon size={20} />} label="Invite your team">
        <Button onClick={copy} disabled={!launch.joinLink}>
          {copied ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
          {copied ? 'Copied' : 'Copy link'}
        </Button>
      </ReadyRow>
      <ReadyRow icon={<DownloadIcon size={20} />} label="Desktop app">
        <Button onClick={() => window.open(`${launch.url}/download`, '_blank')}>Download</Button>
      </ReadyRow>
      <ReadyRow icon={<BotIcon size={20} />} label="Connect agents">
        <span className="flex gap-1.5">
          {(['claude', 'openai', 'cursor'] as const).map((brand) => (
            <Pressable
              key={brand}
              focus="ring"
              aria-label={`Connect ${brand === 'openai' ? 'Codex' : brand === 'claude' ? 'Claude' : 'Cursor'}`}
              onClick={() => window.open(`${launch.url}/?connect=1`, '_blank')}
              className="grid size-8 place-items-center rounded-row bg-surface shadow-ring"
            >
              <BrandMark brand={brand} size={18} />
            </Pressable>
          ))}
        </span>
      </ReadyRow>
    </Shell>
  )
}

/* ---------------------------------------------------------------- */
/* the page                                                         */
/* ---------------------------------------------------------------- */

export function Launch({ email, launchId }: { email: string; launchId: string | null }) {
  const [config, setConfig] = useState<LaunchConfig | null>(null)
  const [launch, setLaunch] = useState<LaunchView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const step = (new URLSearchParams(window.location.search).get('step') ?? 'host') as DraftStep

  useEffect(() => {
    launchApi(call('GET /api/launch'))
      .then((list) => setConfig(list.config))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])

  /* the launch, read once and then every few seconds while it is in flight */
  const launching = launch?.status === 'launching'
  useEffect(() => {
    if (!launchId) return
    let gone = false
    const read = () =>
      launchApi(call('GET /api/launch/:id', { id: launchId }))
        .then((next) => !gone && setLaunch(next))
        .catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)))
    void read()
    const timer = launching ? setInterval(() => void read(), 3000) : undefined
    return () => {
      gone = true
      if (timer) clearInterval(timer)
    }
  }, [launchId, launching])

  const update = useCallback(
    async (patch: Record<string, unknown>) => {
      if (!launch) return
      setLaunch(
        await launchApi(
          call('PATCH /api/launch/:id', { id: launch.id, body: patch as RouteBody<'PATCH /api/launch/:id'> }),
        ),
      )
    },
    [launch],
  )
  const goto = (next: DraftStep) => launch && navigate(`/launch/${launch.id}?step=${next}`)

  if (error)
    return (
      <Shell step={null}>
        <Problem message={error} />
      </Shell>
    )
  if (!config) return <Shell step={null}>{null}</Shell>
  if (!config.enabled)
    return (
      <Shell step={null} onCancel={() => navigate('/')}>
        <Title>Launching is not set up here</Title>
      </Shell>
    )
  if (!launchId)
    return <TeamScreen email={email} onCreated={(created) => navigate(`/launch/${created.id}?step=host`)} />
  if (!launch) return <Shell step={null}>{null}</Shell>
  if (launch.status === 'ready') return <ReadyScreen launch={launch} />
  if (launch.status === 'launching' || launch.status === 'failed')
    return <LaunchingScreen launch={launch} onChange={setLaunch} />
  if (step === 'address')
    return <AddressScreen launch={launch} update={update} onBack={() => goto('host')} onNext={() => goto('signin')} />
  if (step === 'signin')
    return (
      <SignInScreen
        launch={launch}
        config={config}
        update={update}
        onBack={() => goto('address')}
        onLaunched={setLaunch}
      />
    )
  return (
    <HostScreen
      launch={launch}
      config={config}
      update={update}
      onBack={() => navigate('/launch')}
      onNext={() => goto('address')}
    />
  )
}
