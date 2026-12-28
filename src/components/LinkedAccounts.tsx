import { useEffect, useState } from 'react'
import { api, errorMessage, type LinkedAccountInfo } from '../lib/api'
import { openExternal } from '../lib/desktop'
import { posthog } from '../lib/posthog'
import { timeAgo } from '../lib/time'
import { t as translate, useT } from '../lib/i18n'
import { ownSessionId, sessionTitle, useSessions } from '../lib/sessionState'
import { ConfirmDialog } from './ui/alert-dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Note } from './ui/note'
import { CardHeader, CardRow, CardTitle, SettingsCard } from './ui/card'
import { LinkIcon, UnplugIcon } from './ui/icons'

/**
 * The "Other Zoop accounts" card of /settings?pane=keys: the person's accounts
 * on other servers linked here, so one MCP connection reaches them all
 * (server/accounts/linkedAccounts.ts). Linking opens that server's own sign-in and
 * consent page, in the system browser from the desktop app, and comes back
 * to a page that says it worked; the list reads itself again when this
 * window is focused. In the desktop app, the window's other signed-in
 * accounts are offered as one-click links.
 */

const host = (url: string) => {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

export function LinkedAccounts() {
  const t = useT()
  const [accounts, setAccounts] = useState<LinkedAccountInfo[] | null>(null)
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [opened, setOpened] = useState<string | null>(null)
  /* an in-app dialog: window.confirm is a silent "cancel" in the desktop shell */
  const [confirming, setConfirming] = useState<LinkedAccountInfo | null>(null)
  const sessions = useSessions((s) => s.sessions)
  const own = ownSessionId()

  useEffect(() => {
    let live = true
    const load = () =>
      api.listLinkedAccounts().then(
        (res) => live && setAccounts(res.accounts),
        (e: unknown) => {
          console.error(e)
          if (!live) return
          setAccounts([])
          setError(errorMessage(e, translate('agentKeys.linkedLoadFailed')))
        },
      )
    void load()
    /* a link finishes in another tab or the system browser: back here, read again */
    window.addEventListener('focus', load)
    return () => {
      live = false
      window.removeEventListener('focus', load)
    }
  }, [])

  async function link(server: string) {
    setBusy(true)
    setError('')
    setOpened(null)
    try {
      const { authorizeUrl } = await api.startLinkedAccount(server)
      posthog.capture('linked_account_started')
      /* the other server's own page: the system browser from the desktop app, a new tab elsewhere */
      if (!openExternal(authorizeUrl)) window.open(authorizeUrl, '_blank', 'noopener')
      setOpened(host(authorizeUrl))
      setAddress('')
    } catch (e) {
      setError(errorMessage(e, t('agentKeys.linkedFailed')))
    } finally {
      setBusy(false)
    }
  }

  async function unlink(account: LinkedAccountInfo) {
    setError('')
    try {
      await api.unlinkAccount(account.id)
      posthog.capture('linked_account_removed')
      setAccounts((current) => current?.filter((a) => a.id !== account.id) ?? null)
    } catch (e) {
      setError(errorMessage(e, t('agentKeys.linkedFailed')))
    }
  }

  /* the desktop window's other signed-in accounts not linked yet, on another server than this one */
  const linked = new Set((accounts ?? []).map((a) => `${a.server}|${a.email.toLowerCase()}`))
  const suggestions = sessions.filter(
    (s) =>
      s.id !== own &&
      s.account &&
      s.server !== location.origin &&
      !linked.has(`${s.server}|${s.account.email.toLowerCase()}`),
  )

  return (
    <SettingsCard>
      <CardHeader>
        <CardTitle>{t('agentKeys.linkedTitle')}</CardTitle>
      </CardHeader>
      <CardRow>
        <Note>{t('agentKeys.linkedLede')}</Note>
      </CardRow>

      {error && (
        <CardRow>
          <Note tone="error">{error}</Note>
        </CardRow>
      )}

      {accounts?.map((account) => {
        const name = account.email || account.name || host(account.server)
        return (
          <CardRow
            key={account.id}
            label={name}
            action={
              <Button
                size="sm"
                variant="ghost"
                aria-label={t('agentKeys.linkedUnlinkAria', { name })}
                onClick={() => setConfirming(account)}
              >
                <UnplugIcon /> {t('agentKeys.linkedUnlink')}
              </Button>
            }
          >
            <Note>{t('agentKeys.linkedSince', { host: host(account.server), time: timeAgo(account.createdAt) })}</Note>
          </CardRow>
        )
      })}
      {accounts && accounts.length === 0 && <CardRow label={t('agentKeys.linkedNone')} />}

      {suggestions.length > 0 && (
        <CardRow label={t('agentKeys.linkedSuggest')}>
          <div className="flex flex-wrap gap-2">
            {suggestions.map((s) => (
              <Button key={s.id} size="sm" disabled={busy} onClick={() => void link(s.server)}>
                <LinkIcon /> {t('agentKeys.linkedSuggestLink', { name: `${sessionTitle(s)} · ${s.account!.email}` })}
              </Button>
            ))}
          </div>
        </CardRow>
      )}

      <CardRow>
        <form
          className="flex w-full flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (address.trim()) void link(address)
          }}
        >
          <Input
            variant="well"
            className="min-w-0 flex-1"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder="https://team.example.com"
            value={address}
            disabled={busy}
            onChange={(event) => setAddress(event.target.value)}
            aria-label={t('agentKeys.linkedServer')}
          />
          <Button type="submit" variant="primary" disabled={busy || !address.trim()}>
            {busy ? t('agentKeys.linkedLinking') : t('agentKeys.linkedLink')}
          </Button>
        </form>
        {opened && <Note className="mt-2">{t('agentKeys.linkedOpened', { host: opened })}</Note>}
      </CardRow>

      <ConfirmDialog
        open={!!confirming}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t('agentKeys.linkedUnlinkTitle', { name: confirming?.email || confirming?.name || '' })}
        description={t('agentKeys.linkedUnlinkDescription')}
        confirmLabel={t('agentKeys.linkedUnlink')}
        destructive
        onConfirm={() => {
          const target = confirming
          setConfirming(null)
          if (target) void unlink(target)
        }}
      />
    </SettingsCard>
  )
}
