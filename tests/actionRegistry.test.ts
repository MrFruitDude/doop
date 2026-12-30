// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/lib/posthog', () => ({ posthog: { capture: vi.fn() } }))

const { ACTIONS, actionById, dispatchActionKey, isEnabled, setActionHost } = await import('../src/lib/actions/registry')
const { TOOLS } = await import('../src/lib/tools')
const { boundOn } = await import('../src/lib/actions/chords')
const { useStore } = await import('../src/lib/store')
const { api } = await import('../src/lib/api')
type ActionHost = import('../src/lib/actions/registry').ActionHost
type Chord = import('../src/lib/actions/chords').Chord

/* off a Mac, Ctrl and the mod key are one key */
function chordId(c: Chord, mac: boolean) {
  const ctrl = mac ? c.ctrl : false
  const mod = mac ? c.mod : c.mod || c.ctrl
  return [ctrl && 'ctrl', c.alt && 'alt', c.shift && 'shift', mod && 'mod', c.code ?? c.key?.toLowerCase()]
    .filter(Boolean)
    .join('+')
}

function keyEvent(key: string, mods: Partial<KeyboardEvent> = {}, code = '') {
  return {
    key,
    code,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    preventDefault: vi.fn(),
    ...mods,
  }
}

function stubHost(): ActionHost {
  return {
    canvasId: 'c1',
    guest: false,
    presenting: false,
    openPalette: vi.fn(),
    openAgent: vi.fn(),
    openShortcuts: vi.fn(),
    goToFiles: vi.fn(),
    openSettings: vi.fn(),
    openDocs: vi.fn(),
    contactSupport: vi.fn(),
    openFind: vi.fn(),
    findStep: vi.fn(),
    openExport: vi.fn(),
    openImport: vi.fn(),
    openVersionHistory: vi.fn(),
    openLink: vi.fn(),
    placeImage: vi.fn(),
    newCanvas: vi.fn(),
    duplicateCanvas: vi.fn(),
    present: vi.fn(),
    toggleHideUi: vi.fn(),
  }
}

describe('the action list', () => {
  it('names every action once', () => {
    const ids = ACTIONS.map((a) => a.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it.each([true, false])('binds no chord twice, nor a tool’s key (Mac: %s)', (mac) => {
    const seen = new Map<string, string>()
    for (const tool of TOOLS) seen.set(tool.key.toLowerCase(), `tool ${tool.id}`)
    for (const action of ACTIONS) {
      for (const chord of (action.keys ?? []).filter((c) => boundOn(c, mac))) {
        const id = chordId(chord, mac)
        expect(seen.get(id), `${action.id} takes ${id}`).toBeUndefined()
        seen.set(id, action.id)
      }
    }
  })
})

describe('dispatchActionKey', () => {
  let host: ActionHost
  beforeEach(() => {
    host = stubHost()
    setActionHost(host)
    useStore.setState({ canvas: null, role: 'edit' } as never)
  })
  afterEach(() => setActionHost(null))

  it('opens the palette on ⌘K, even from a field', () => {
    const e = keyEvent('k', { metaKey: true })
    expect(dispatchActionKey(e, true, true)).toBe(true)
    expect(host.openPalette).toHaveBeenCalled()
    expect(e.preventDefault).toHaveBeenCalled()
  })

  it('opens the shortcuts sheet on ⌃⇧?', () => {
    expect(dispatchActionKey(keyEvent('?', { ctrlKey: true, shiftKey: true }, 'Slash'), false, true)).toBe(true)
    expect(host.openShortcuts).toHaveBeenCalled()
  })

  it('leaves keys alone while presenting', () => {
    setActionHost({ ...host, presenting: true })
    expect(dispatchActionKey(keyEvent('k', { metaKey: true }), false, true)).toBe(false)
  })

  it('offers to hide the UI over the canvas only, as the player keeps its own controls', () => {
    expect(isEnabled(actionById('ui'))).toBe(true)
    setActionHost({ ...host, presenting: true })
    expect(isEnabled(actionById('ui'))).toBe(false)
  })

  it('keeps a bare key out of fields', () => {
    expect(dispatchActionKey(keyEvent('n'), true, true)).toBe(false)
  })

  it("toggles the pixel grid on ⇧' by code", () => {
    const before = useStore.getState().viewOptions.pixelGrid
    dispatchActionKey(keyEvent('"', { shiftKey: true }, 'Quote'), false, true)
    expect(useStore.getState().viewOptions.pixelGrid).toBe(!before)
  })

  it('toggles the view on ⇧C and ⌘Y', () => {
    const before = useStore.getState().viewOptions.comments
    dispatchActionKey(keyEvent('C', { shiftKey: true }), false, true)
    expect(useStore.getState().viewOptions.comments).toBe(!before)
    dispatchActionKey(keyEvent('y', { metaKey: true }), false, true)
    expect(useStore.getState().outlines).toBe(true)
  })

  it('says what ⇧C did, and puts the Comment tool away with the pins it hides', () => {
    useStore.getState().setTool('comment')
    dispatchActionKey(keyEvent('C', { shiftKey: true }), false, true)
    expect(useStore.getState()).toMatchObject({ tool: 'select', viewOptions: { comments: false } })
    expect(useStore.getState().notice?.text).toBe('Comments hidden')
    dispatchActionKey(keyEvent('C', { shiftKey: true }), false, true)
    expect(useStore.getState().viewOptions.comments).toBe(true)
    expect(useStore.getState().notice?.text).toBe('Comments visible')
  })

  it('swallows a held key for a command that must not repeat', () => {
    const e = keyEvent('k', { metaKey: true, repeat: true })
    expect(dispatchActionKey(e, false, true)).toBe(true)
    expect(host.openPalette).not.toHaveBeenCalled()
  })

  it('keeps ⌘A from the browser when everything is already selected', () => {
    for (let i = 0; i < 2; i++) {
      const e = keyEvent('a', { metaKey: true })
      expect(dispatchActionKey(e, false, true)).toBe(true)
      expect(e.preventDefault).toHaveBeenCalled()
    }
  })

  it('leaves a chord to the browser when its command has nothing to act on', () => {
    /* ⌘G with nothing picked: the group command is disabled */
    const e = keyEvent('g', { metaKey: true }, 'KeyG')
    expect(dispatchActionKey(e, false, true)).toBe(false)
    expect(e.preventDefault).not.toHaveBeenCalled()
  })
})

describe('the image actions', () => {
  const IMAGE_ACTIONS = [
    'image-edit',
    'image-remove-background',
    'image-extract-object',
    'image-layers',
    'image-make-editable',
    'image-upscale-2k',
    'image-upscale-4k',
    'image-upscale-8k',
  ]

  function pick(inner: string, selector: string) {
    const frame = {
      id: 'f1',
      canvasId: 'c1',
      pageId: 'p1',
      name: 'Frame',
      x: 0,
      y: 0,
      width: 400,
      height: 300,
      html: `<!doctype html><html><head></head><body>${inner}</body></html>`,
      createdAt: 0,
      updatedAt: 0,
      updatedBy: 'me',
    }
    useStore.setState({
      canvas: { id: 'c1', name: 'Canvas', frames: [frame], pages: [{ id: 'p1', name: 'Page 1' }], role: 'edit' },
      activePageId: 'p1',
      selectedId: 'f1',
      selectedIds: ['f1'],
      selectedElement: { frameId: 'f1', selector },
      selectedElements: [selector],
    } as never)
  }

  beforeEach(() => {
    setActionHost(stubHost())
    /* the model list stays unknown: no request leaves the test */
    vi.spyOn(api, 'imageModels').mockReturnValue(new Promise(() => {}))
  })
  afterEach(() => {
    setActionHost(null)
    vi.restoreAllMocks()
  })

  it('sit in the Object menu, editors only, with no chord', () => {
    for (const id of IMAGE_ACTIONS) {
      const action = ACTIONS.find((a) => a.id === id)
      expect(action, id).toBeDefined()
      expect(action!.menu).toBe('object')
      expect(action!.edit).toBe(true)
      expect(action!.keys ?? []).toEqual([])
    }
    /* one section of their own, after the other Object rows */
    const sections = new Set(IMAGE_ACTIONS.map((id) => ACTIONS.find((a) => a.id === id)!.section))
    expect(sections.size).toBe(1)
    const [section] = sections
    const others = ACTIONS.filter((a) => a.menu === 'object' && !IMAGE_ACTIONS.includes(a.id))
    expect(others.every((a) => a.section < section!)).toBe(true)
  })

  it('are disabled when the picked layer is not a picture', () => {
    pick('<p>Hello</p>', 'body > p:nth-of-type(1)')
    for (const id of IMAGE_ACTIONS) expect(isEnabled(ACTIONS.find((a) => a.id === id)!), id).toBe(false)
  })

  it('are enabled on a picked image while the model list is not known', () => {
    pick('<img src="/a/x.png" alt="">', 'body > img:nth-of-type(1)')
    for (const id of IMAGE_ACTIONS) expect(isEnabled(ACTIONS.find((a) => a.id === id)!), id).toBe(true)
  })
})
