import { useCallback, useEffect, useState } from 'react'
import type { TouchIdDevice } from '../../shared/touchId'
import { useT } from '../lib/i18n'
import {
  disableTouchId,
  enableTouchId,
  listTouchIdDevices,
  removeTouchIdDevice,
  shellHasTouchId,
  touchIdCancelled,
  touchIdErrorMessage,
  touchIdStatus,
  type TouchIdStatus,
} from '../lib/touchId'
import { Button } from './ui/button'
import { CardDescription, CardHeader, CardRow, CardTitle, SettingsCard } from './ui/card'
import { Note } from './ui/note'
import { Switch } from './ui/switch'

/** This Mac's Touch ID state and the account's Macs (an empty list when they cannot be read). */
function load() {
  return Promise.all([touchIdStatus(), listTouchIdDevices().catch((): TouchIdDevice[] => [])])
}

/** Settings → Your account: Touch ID sign-in for this Mac (in the desktop app on a Mac with
 *  Touch ID), and every Mac it is on for this account, each removable. Hidden in a browser
 *  with no Mac to list. */
export function TouchIdCard() {
  const t = useT()
  const [status, setStatus] = useState<TouchIdStatus>({ available: false, enabled: false })
  const [devices, setDevices] = useState<TouchIdDevice[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    const [nextStatus, nextDevices] = await load()
    setStatus(nextStatus)
    setDevices(nextDevices)
  }, [])

  useEffect(() => {
    let live = true
    void load().then(([nextStatus, nextDevices]) => {
      if (!live) return
      setStatus(nextStatus)
      setDevices(nextDevices)
    })
    return () => {
      live = false
    }
  }, [])

  async function toggle(on: boolean) {
    setBusy(true)
    setError(null)
    try {
      await (on ? enableTouchId() : disableTouchId())
    } catch (e) {
      if (!touchIdCancelled(e)) setError(touchIdErrorMessage(e, t('account.touchIdFailed')))
    } finally {
      await refresh()
      setBusy(false)
    }
  }

  async function remove(id: string) {
    setError(null)
    try {
      await removeTouchIdDevice(id)
    } catch (e) {
      setError(touchIdErrorMessage(e, t('account.touchIdFailed')))
    }
    await refresh()
  }

  const thisMac = shellHasTouchId() && status.available
  if (devices === null || (!thisMac && devices.length === 0)) return null

  return (
    <SettingsCard>
      <CardHeader>
        <CardTitle>{t('account.touchIdTitle')}</CardTitle>
        <CardDescription>{t('account.touchIdDescription')}</CardDescription>
      </CardHeader>
      {thisMac && (
        <CardRow
          label={t('account.touchIdThisMac')}
          action={
            <Switch
              checked={status.enabled}
              disabled={busy}
              aria-label={t('account.touchIdThisMac')}
              onCheckedChange={(on) => void toggle(on)}
            />
          }
        >
          {error ? (
            <Note tone="error">{error}</Note>
          ) : (
            <Note>{t(status.enabled ? 'account.touchIdOnHint' : 'account.touchIdOffHint')}</Note>
          )}
        </CardRow>
      )}
      {devices.map((device) => (
        <CardRow
          key={device.id}
          label={device.name}
          action={
            <Button size="sm" variant="danger" onClick={() => void remove(device.id)}>
              {t('account.touchIdRemove')}
            </Button>
          }
        >
          <Note>
            {device.lastUsedAt
              ? t('account.touchIdLastUsed', { date: new Date(device.lastUsedAt).toLocaleDateString() })
              : t('account.touchIdNeverUsed', { date: new Date(device.createdAt).toLocaleDateString() })}
          </Note>
        </CardRow>
      ))}
      {!thisMac && error && <Note tone="error">{error}</Note>}
    </SettingsCard>
  )
}
