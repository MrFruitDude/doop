import { useEffect, useState, type ReactNode } from 'react'
import { agentBrandOf } from '../../shared/agentBrand'
import { navigate } from '../lib/navigate'
import type { WebhookInfo } from '../../shared/webhooks'
import type { IntegrationsStatus } from '../../shared/api/integrations'
import type { McpConnectionInfo } from '../../shared/api/agentSettings'
import { api } from '../lib/api'
import { posthog } from '../lib/posthog'
import { connectIntegration } from '../lib/integrationConnect'
import { clientIntegrations, type ClientIntegration } from '../integrations'
import { CardMenu, DisconnectItem, Fact, IntegrationCard, NotSetUpFact } from '../integrations/ui'
import { BrandToolkitCard } from '../integrations/BrandToolkitCard'
import { AgentTile } from '../components/AgentIcon'
import { ConnectModal } from '../components/ConnectModal'
import { AppIcon } from '../components/ui/brand-mark'
import { Button } from '../components/ui/button'
import { Callout } from '../components/ui/callout'
import { DropdownMenuItem } from '../components/ui/dropdown-menu'
import { ClockIcon, LinkIcon, UserIcon } from '../components/ui/icons'
import { Skeleton } from '../components/ui/skeleton'
import { Toast } from '../components/ui/toast'
import { ConfirmDialog } from '../components/ui/alert-dialog'
import { t as translate, useT } from '../lib/i18n'
import { EDITOR_EXTENSION_ID } from '../../shared/editorConnect'

/** Meta plus every registered extension — what the disconnect dialog names. */
type Disconnectable = { name: string; copy: string; disconnect: () => Promise<IntegrationsStatus> }

/** The Settings panes this one sends people on to. */
export type IntegrationsTarget = 'keys' | 'webhooks'

const DAY = 86_400_000
const CLI_INSTALL = 'npm i -g @doop-design/cli'
const VSCODE_LISTING = `https://marketplace.visualstudio.com/items?itemName=${EDITOR_EXTENSION_ID}`
/* how many connected agents the coding agents card shows */
const AGENT_FACES = 4

/** The OAuth round-trips land back here with their outcome in the query. */
function readNotice(): { tone: 'error' | 'success'; text: string } | null {
  const q = new URLSearchParams(location.search)
  const providers = [{ id: 'meta', name: 'Meta' }, ...clientIntegrations.filter((i) => i.SettingsCard)]
  for (const p of providers) {
    const error = q.get(`${p.id}Error`)
    if (error) return { tone: 'error', text: error }
    if (q.get(p.id) === 'connected')
      return { tone: 'success', text: translate('automations.providerConnected', { name: p.name }) }
  }
  return null
}

/** One connected agent per product, as their app icons: two Claude Code sessions are one face. */
function agentFaces(connections: McpConnectionInfo[]) {
  const seen = new Set<string>()
  const faces: { key: string; name: string }[] = []
  for (const connection of connections) {
    const key = agentBrandOf(connection.name) ?? connection.name
    if (seen.has(key)) continue
    seen.add(key)
    faces.push({ key, name: connection.name })
  }
  return faces
}

/** A fresh canvas, opened on an import source: Home makes it where New canvas would, with its upgrade wall. */
function startImport(source: string) {
  posthog.capture('integration_import_started', { source })
  navigate(`/?import=${encodeURIComponent(source)}`)
}

/**
 * Integrations, a pane of Settings: every outside service and tool Zoop works
 * with, one card each, in three groups (the team's tools, agents and code,
 * import sources). Connections are per user, not per canvas — an automation or
 * an import you start draws on them wherever it runs. The OAuth round trips
 * still land on /integrations, which opens Settings here.
 */
export function IntegrationsPane({ openPane }: { openPane: (pane: IntegrationsTarget) => void }) {
  const t = useT()
  const [status, setStatus] = useState<IntegrationsStatus | null>(null)
  const [agents, setAgents] = useState<McpConnectionInfo[] | null>(null)
  const [webhooks, setWebhooks] = useState<WebhookInfo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [confirmDisconnect, setConfirmDisconnect] = useState<Disconnectable | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  /* read once: the warning is about the week ahead, not this render */
  const [now] = useState(() => Date.now())
  /* read once (initialisers run twice under StrictMode, so the URL is
     cleaned in an effect, not here) */
  const [notice] = useState(readNotice)

  useEffect(() => {
    api.integrations().then(setStatus).catch(console.error)
    api.listMcpConnections().then(setAgents, (error: unknown) => {
      console.error(error)
      setAgents([])
    })
    api.listWebhooks().then(setWebhooks, (error: unknown) => {
      console.error(error)
      setWebhooks([])
    })
    if (notice) history.replaceState(null, '', location.pathname)
  }, [notice])

  function showToast(message: string) {
    setToast(message)
    window.setTimeout(() => setToast(null), 2400)
  }

  /** Leave for Meta's consent screen. */
  async function connectMeta() {
    if (busy) return
    setBusy(true)
    try {
      const destination = await connectIntegration('meta', () =>
        posthog.capture('integration_connect_started', { provider: 'meta' }),
      )
      if (destination === 'browser') setBusy(false)
    } catch (error) {
      console.error(error)
      showToast(t('automations.metaStartFailed'))
      setBusy(false)
    }
  }

  function requestDisconnect(target: Disconnectable, provider: string) {
    setConfirmDisconnect({
      ...target,
      disconnect: async () => {
        const fresh = await target.disconnect()
        posthog.capture('integration_disconnected', { provider })
        return fresh
      },
    })
  }

  async function runDisconnect(target: Disconnectable) {
    setBusy(true)
    try {
      setStatus(await target.disconnect())
    } catch (error) {
      console.error(error)
      showToast(t('automations.disconnectFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function copyInstall() {
    try {
      await navigator.clipboard.writeText(CLI_INSTALL)
      showToast(t('automations.cliCopied'))
    } catch {
      showToast(t('automations.copyFailed', { command: CLI_INSTALL }))
    }
  }

  function card(integration: ClientIntegration, loaded: IntegrationsStatus) {
    if (!integration.SettingsCard) return null
    return (
      <integration.SettingsCard
        key={integration.id}
        status={loaded}
        busy={busy}
        setBusy={setBusy}
        setStatus={setStatus}
        showToast={showToast}
        startImport={startImport}
        requestDisconnect={() =>
          requestDisconnect(
            { name: integration.name, copy: t(integration.disconnectCopy), disconnect: integration.disconnect },
            integration.id,
          )
        }
      />
    )
  }

  const meta = status?.meta
  const metaEndsIn = meta?.connected && meta.expiresAt ? Math.max(0, Math.ceil((meta.expiresAt - now) / DAY)) : null
  const metaEnding = metaEndsIn !== null && metaEndsIn <= 7
  const metaUnavailable = !!meta && !meta.enabled && !meta.connected
  const faces = agents ? agentFaces(agents) : []
  const webhookCount = webhooks?.length ?? 0
  /* one primary on the screen: an ending Meta connection, else the first agent */
  const agentsPrimary = !metaEnding && agents !== null && agents.length === 0
  const teamTools = clientIntegrations.filter((integration) => integration.group === 'team')
  const importSources = clientIntegrations.filter((integration) => integration.group === 'import')

  return (
    <div className="@container">
      {notice && (
        <Callout tone={notice.tone} className="mb-6 max-w-[720px]">
          {notice.text}
        </Callout>
      )}

      <Section title={t('automations.sectionTeam')} wide={false}>
        {!meta || !status ? (
          <>
            <Skeleton shape="card" />
            <Skeleton shape="card" />
            <Skeleton shape="card" />
          </>
        ) : (
          <>
            {teamTools.map((integration) => card(integration, status))}
            <IntegrationCard
              tile={<AppIcon brand="meta" size={40} flat />}
              name="Meta Ads"
              line={t('automations.metaLine')}
              unavailable={metaUnavailable}
              facts={
                metaEnding ? (
                  <Fact icon={<ClockIcon size={13} />}>
                    {meta.expiresAt && meta.expiresAt <= now
                      ? t('automations.accessEnded')
                      : metaEndsIn === 0
                        ? t('automations.endsToday')
                        : t('automations.endsIn', { count: metaEndsIn })}
                  </Fact>
                ) : meta.connected ? (
                  meta.accountName && <Fact icon={<UserIcon size={13} />}>{meta.accountName}</Fact>
                ) : metaUnavailable ? (
                  <NotSetUpFact />
                ) : null
              }
              actions={
                meta.connected ? (
                  <>
                    {metaEnding && (
                      <Button variant="primary" disabled={busy || !meta.enabled} onClick={() => void connectMeta()}>
                        {t('automations.reconnect')}
                      </Button>
                    )}
                    <CardMenu name="Meta Ads" disabled={busy}>
                      {!metaEnding && meta.enabled && (
                        <DropdownMenuItem onSelect={() => void connectMeta()}>
                          {t('automations.reconnect')}
                        </DropdownMenuItem>
                      )}
                      <DisconnectItem
                        onSelect={() =>
                          requestDisconnect(
                            { name: 'Meta', copy: t('automations.metaDisconnectCopy'), disconnect: api.disconnectMeta },
                            'meta',
                          )
                        }
                      />
                    </CardMenu>
                  </>
                ) : (
                  <Button disabled={busy || !meta.enabled} onClick={() => void connectMeta()}>
                    {t('automations.connect')}
                  </Button>
                )
              }
            />
          </>
        )}
      </Section>

      <Section title={t('automations.sectionAgents')}>
        <IntegrationCard
          tile={<AppIcon brand="agents" size={40} flat />}
          name={t('automations.agentsName')}
          line={t('automations.agentsLine')}
          facts={
            faces.length > 0 && (
              <span className="flex items-center gap-1.5">
                {faces.slice(0, AGENT_FACES).map((face) => (
                  <span key={face.key} title={face.name} className="flex">
                    <AgentTile name={face.name} size={22} />
                  </span>
                ))}
                {faces.length > AGENT_FACES && <Fact>+{faces.length - AGENT_FACES}</Fact>}
              </span>
            )
          }
          actions={
            agents === null ? null : agents.length > 0 ? (
              <Button onClick={() => openPane('keys')}>{t('automations.manage')}</Button>
            ) : (
              <Button variant={agentsPrimary ? 'primary' : 'default'} onClick={() => setConnecting(true)}>
                {t('automations.connectAgent')}
              </Button>
            )
          }
        />
        <IntegrationCard
          tile={<AppIcon brand="vscode" size={40} flat />}
          name="VS Code"
          line={t('automations.vscodeLine')}
          actions={
            <Button asChild>
              <a href={VSCODE_LISTING} target="_blank" rel="noreferrer">
                {t('automations.install')}
              </a>
            </Button>
          }
        />
        <IntegrationCard
          tile={<AppIcon brand="cli" size={40} flat />}
          name={t('automations.cliName')}
          line={t('automations.cliLine')}
          actions={<Button onClick={() => void copyInstall()}>{t('automations.copyInstall')}</Button>}
        />
        <IntegrationCard
          tile={<AppIcon brand="webhooks" size={40} flat />}
          name={t('automations.webhooksName')}
          line={t('automations.webhooksLine')}
          facts={
            webhookCount > 0 && (
              <Fact icon={<LinkIcon size={13} />}>{t('automations.webhookCount', { count: webhookCount })}</Fact>
            )
          }
          actions={
            webhooks === null ? null : (
              <Button onClick={() => openPane('webhooks')}>
                {webhookCount > 0 ? t('automations.manage') : t('automations.addWebhook')}
              </Button>
            )
          }
        />
        <BrandToolkitCard showToast={showToast} />
      </Section>

      <Section title={t('automations.sectionImport')}>
        {status ? importSources.map((integration) => card(integration, status)) : <Skeleton shape="card" />}
        <ImportCard brand="github" name="GitHub" line={t('automations.githubLine')} source="github" />
        <ImportCard
          brand="live-app"
          name={t('automations.liveAppName')}
          line={t('automations.liveAppLine')}
          source="liveapp"
        />
        <ImportCard
          brand="website"
          name={t('automations.websiteName')}
          line={t('automations.websiteLine')}
          source="website"
        />
      </Section>

      {connecting && <ConnectModal onClose={() => setConnecting(false)} />}
      <ConfirmDialog
        open={!!confirmDisconnect}
        onOpenChange={(open) => !open && setConfirmDisconnect(null)}
        title={t('automations.disconnectTitle', { name: confirmDisconnect?.name ?? '' })}
        description={confirmDisconnect?.copy ?? ''}
        confirmLabel={t('automations.disconnect')}
        destructive
        onConfirm={() => {
          const target = confirmDisconnect
          setConfirmDisconnect(null)
          if (target) void runDisconnect(target)
        }}
      />
      {toast && <Toast>{toast}</Toast>}
    </div>
  )
}

/** A group of cards under its heading: three across for the team's tools, four for the rest. */
function Section({ title, wide = true, children }: { title: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className="mb-12 last:mb-0">
      <h2 className="mb-3 text-heading font-medium">{title}</h2>
      <div
        className={wide ? 'grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-4' : 'grid gap-3 @xl:grid-cols-2 @3xl:grid-cols-3'}
      >
        {children}
      </div>
    </section>
  )
}

/** A source to import from: nothing to connect, its button starts an import on a fresh canvas. */
function ImportCard({
  brand,
  name,
  line,
  source,
}: {
  brand: 'github' | 'live-app' | 'website'
  name: string
  line: string
  source: string
}) {
  const t = useT()
  return (
    <IntegrationCard
      tile={<AppIcon brand={brand} size={40} flat />}
      name={name}
      line={line}
      actions={<Button onClick={() => startImport(source)}>{t('automations.import')}</Button>}
    />
  )
}
