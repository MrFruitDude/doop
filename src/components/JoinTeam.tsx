import * as React from 'react'
import { useT } from '../lib/i18n'
import { chooseServer, serverErrorMessage } from '../lib/desktopServer'
import { hasSessions } from '../lib/sessionState'
import { openSession } from '../lib/desktopSessions'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Modal, ModalActions, ModalLede, ModalSpacer, ModalTitle } from './ui/modal'

/**
 * Join a team: the person pastes the team's link (an invite, or any page of
 * it) or its address, and the desktop app opens it beside their other teams.
 * That the team lives on a server of its own is the app's business: the shell
 * checks it answers, asks once before trusting a new one, and opens an
 * invite's page there (desktop/src-tauri/src/sessions.rs). A shell from before
 * sessions restarts onto it instead. `initial` brings back an address that
 * could not be opened, with the reason.
 */
export function JoinTeamModal({
  onClose,
  currentTeam,
  initial,
}: {
  onClose: () => void
  /** the team on screen, for signing in to it as someone else */
  currentTeam: string
  initial?: { address: string; error: string }
}) {
  const t = useT()
  const [address, setAddress] = React.useState(initial?.address ?? '')
  const [error, setError] = React.useState<string | null>(initial?.error ?? null)
  const [busy, setBusy] = React.useState(false)

  async function join(newAccount = false) {
    setBusy(true)
    setError(null)
    try {
      if (hasSessions()) {
        const opened = await openSession(newAccount ? location.origin : address.trim(), newAccount)
        if (opened) return onClose()
      } else if (await chooseServer(address.trim())) return
      setBusy(false)
    } catch (err) {
      setError(serverErrorMessage(err, t('auth.serverFailed')))
      setBusy(false)
    }
  }

  return (
    <Modal size="sm" onClose={onClose}>
      <ModalTitle>{t('shell.joinTeamTitle')}</ModalTitle>
      <ModalLede>{t('shell.joinTeamLede')}</ModalLede>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void join()
        }}
      >
        <Input
          variant="well"
          className="mt-5"
          autoFocus
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="https://team.example.com/join/…"
          value={address}
          disabled={busy}
          onChange={(event) => setAddress(event.target.value)}
          aria-label={t('shell.joinTeamAddress')}
        />
        {error && <p className="mt-2 text-label text-accent-ink">{error}</p>}
        <ModalActions>
          {hasSessions() && (
            <>
              <Button type="button" variant="link" disabled={busy} onClick={() => void join(true)}>
                {t('shell.joinTeamOtherAccount', { name: currentTeam })}
              </Button>
              <ModalSpacer />
            </>
          )}
          <Button type="button" onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !address.trim()}>
            {busy ? t('shell.joinTeamJoining') : t('shell.joinTeamSubmit')}
          </Button>
        </ModalActions>
      </form>
    </Modal>
  )
}
