import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { resolveToken, sortTokens, type DesignToken } from '../../shared/designTokens'
import { useT, type PlainMessageKey } from '../lib/i18n'
import { closeImageDialog, runImageAction, useImageDialog, type ImageDialogMode } from '../lib/imageAi'
import { useStore } from '../lib/store'
import { Button } from './ui/button'
import { Chip } from './ui/chip'
import { Field, Label } from './ui/field'
import { Input } from './ui/input'
import { Modal, ModalActions, ModalLede, ModalSpacer, ModalTitle } from './ui/modal'
import { Textarea } from './ui/textarea'

/** The preset chips: a label, and the prompt it starts from. */
const PRESETS: { label: PlainMessageKey; prompt: PlainMessageKey }[] = [
  { label: 'actions.imagePresetTranslate', prompt: 'actions.imagePresetTranslatePrompt' },
  { label: 'actions.imagePresetHeadline', prompt: 'actions.imagePresetHeadlinePrompt' },
  { label: 'actions.imagePresetRecolour', prompt: 'actions.imagePresetRecolourPrompt' },
  { label: 'actions.imagePresetRestyle', prompt: 'actions.imagePresetRestylePrompt' },
]

/** The most colour chips the dialog shows. */
const MAX_COLOURS = 12
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const NO_TOKENS: readonly DesignToken[] = []

/** The canvas's colour tokens that resolve to a hex value, in the Tokens panel's order. */
function colourChips(tokens: readonly DesignToken[]): { name: string; value: string }[] {
  return sortTokens(tokens.filter((token) => token.type === 'color'))
    .map((token) => ({ name: token.name.replace(/^--color-/, ''), value: resolveToken(tokens, token.name) ?? '' }))
    .filter((chip) => HEX.test(chip.value))
    .slice(0, MAX_COLOURS)
}

/** Where a quoted placeholder ("…") sits in a preset, so typing replaces it. */
function placeholderRange(text: string): [number, number] | null {
  const at = text.indexOf('…')
  return at < 0 ? null : [at, at + 1]
}

/** "Edit with AI…": what to change in the picked picture, from a preset or the canvas's colours. */
function EditForm({ onClose }: { onClose: () => void }) {
  const t = useT()
  /* mounted only while the dialog is open, so this read never runs for a closed one */
  const tokens = useStore((s) => s.canvas?.tokens) ?? NO_TOKENS
  const colours = useMemo(() => colourChips(tokens), [tokens])
  const [prompt, setPrompt] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  /* the selection to put in the field once the new prompt is in it */
  const nextSelection = useRef<[number, number] | null>(null)

  useLayoutEffect(() => {
    const range = nextSelection.current
    const el = field.current
    if (!range || !el) return
    nextSelection.current = null
    el.focus()
    el.setSelectionRange(range[0], range[1])
  }, [prompt])

  function fill(text: string) {
    const end = text.length
    nextSelection.current = placeholderRange(text) ?? [end, end]
    setPrompt(text)
  }

  function insert(value: string) {
    const el = field.current
    const start = el?.selectionStart ?? prompt.length
    const end = el?.selectionEnd ?? prompt.length
    nextSelection.current = [start + value.length, start + value.length]
    setPrompt(prompt.slice(0, start) + value + prompt.slice(end))
  }

  const clean = prompt.trim()
  function run(e?: FormEvent) {
    e?.preventDefault()
    if (!clean) return
    void runImageAction('edit', { prompt: clean })
    onClose()
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) run(e)
  }

  return (
    <form onSubmit={run}>
      <ModalTitle>{t('actions.imageEditTitle')}</ModalTitle>
      <ModalLede>{t('actions.imageEditLede')}</ModalLede>
      <Field className="mt-4" label={t('actions.imageEditPrompt')} labelVariant="form" htmlFor="image-edit-prompt">
        <Textarea
          id="image-edit-prompt"
          ref={field}
          autoFocus
          variant="well"
          rows={4}
          maxLength={4000}
          value={prompt}
          placeholder={t('actions.imageEditPlaceholder')}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </Field>
      <div className="mt-4">
        <Label variant="caption">{t('actions.imageEditPresets')}</Label>
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <Chip key={preset.label} onClick={() => fill(t(preset.prompt))}>
              {t(preset.label)}
            </Chip>
          ))}
        </div>
      </div>
      {colours.length > 0 && (
        <div className="mt-4">
          <Label variant="caption">{t('actions.imageEditTokens')}</Label>
          <div className="flex flex-wrap gap-1.5">
            {colours.map((colour) => (
              <Chip
                key={colour.name}
                aria-label={t('actions.imageEditTokenInsert', colour)}
                title={colour.name}
                icon={<span className="size-2.5 rounded-full" style={{ backgroundColor: colour.value }} />}
                onClick={() => insert(colour.value)}
              >
                <span className="font-mono">{colour.value}</span>
              </Chip>
            ))}
          </div>
        </div>
      )}
      <ModalActions>
        <ModalSpacer />
        <Button variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" type="submit" disabled={!clean}>
          {t('actions.imageEditRun')}
        </Button>
      </ModalActions>
    </form>
  )
}

/** "Extract object…": the one thing to keep, everything else made transparent. */
function ExtractForm({ onClose }: { onClose: () => void }) {
  const t = useT()
  const [subject, setSubject] = useState('')
  const clean = subject.trim()
  function run(e: FormEvent) {
    e.preventDefault()
    if (!clean) return
    void runImageAction('cutout', { subject: clean })
    onClose()
  }
  return (
    <form onSubmit={run}>
      <ModalTitle>{t('actions.imageExtractTitle')}</ModalTitle>
      <ModalLede>{t('actions.imageExtractLede')}</ModalLede>
      <Field
        className="mt-4"
        label={t('actions.imageExtractSubject')}
        labelVariant="form"
        htmlFor="image-extract-subject"
      >
        <Input
          id="image-extract-subject"
          autoFocus
          variant="well"
          maxLength={200}
          value={subject}
          placeholder={t('actions.imageExtractPlaceholder')}
          onChange={(e) => setSubject(e.target.value)}
        />
      </Field>
      <ModalActions>
        <ModalSpacer />
        <Button variant="ghost" onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" type="submit" disabled={!clean}>
          {t('actions.imageExtractRun')}
        </Button>
      </ModalActions>
    </form>
  )
}

/** The prompt "Edit with AI…" and "Extract object…" ask for before the picture goes to the image model. Esc,
 *  the ×, Cancel and the backdrop close it with nothing sent. */
export function ImageEditDialog({ mode, onClose }: { mode: ImageDialogMode; onClose: () => void }) {
  return (
    <Modal size="sm" onClose={onClose}>
      {mode === 'edit' ? <EditForm onClose={onClose} /> : <ExtractForm onClose={onClose} />}
    </Modal>
  )
}

/** Mounted once by the canvas page: shows the dialog the registry's actions open. */
export function ImageEditHost() {
  const mode = useImageDialog()
  /* leaving the canvas leaves the dialog behind, not open on the next one */
  useEffect(() => closeImageDialog, [])
  return mode ? <ImageEditDialog mode={mode} onClose={closeImageDialog} /> : null
}
