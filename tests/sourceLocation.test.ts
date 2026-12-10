import { describe, expect, it } from 'vitest'
import { formatSourceLocation, isLoopbackUrl, openSourceUrl, parseSourceStamp } from '../shared/sourceLocation.ts'

describe('parseSourceStamp', () => {
  it('reads the stamp the Vite plugin writes', () => {
    expect(parseSourceStamp('src/App.tsx:12:4')).toEqual({ file: 'src/App.tsx', line: 12, column: 4 })
    expect(parseSourceStamp(' apps/web/src/Card.tsx:1:0 ')).toEqual({
      file: 'apps/web/src/Card.tsx',
      line: 1,
      column: 0,
    })
    expect(formatSourceLocation({ file: 'src/App.tsx', line: 12, column: 4 })).toBe('src/App.tsx:12:4')
  })

  it('refuses anything that leaves the repository or is not shaped like a stamp', () => {
    for (const stamp of [
      undefined,
      null,
      '',
      'src/App.tsx',
      'src/App.tsx:12',
      'src/App.tsx:0:1',
      '/etc/passwd:1:1',
      'C:/Users/x/App.tsx:1:1',
      'src\\App.tsx:1:1',
      '../secret.txt:1:1',
      'src/../../secret.txt:1:1',
      'src//App.tsx:1:1',
      'src/App.tsx:1:1:1',
      'src/App.tsx:a:1',
    ])
      expect(parseSourceStamp(stamp), String(stamp)).toBeUndefined()
  })
})

describe('openSourceUrl', () => {
  const at = { file: 'src/App.tsx', line: 3, column: 5 }

  it('asks the dev server the frame was captured from, at its root, when it is on this computer', () => {
    expect(openSourceUrl('http://localhost:5173/app/settings/profile', at)).toBe(
      'http://localhost:5173/@doop/open?file=src%2FApp.tsx%3A3%3A5',
    )
    expect(openSourceUrl('http://127.0.0.1:3000/', at)).toBe(
      'http://127.0.0.1:3000/@doop/open?file=src%2FApp.tsx%3A3%3A5',
    )
    expect(openSourceUrl('https://[::1]:8443/', at)).toBe('https://[::1]:8443/@doop/open?file=src%2FApp.tsx%3A3%3A5')
    expect(openSourceUrl('http://shop.localhost:5173/', at)).toBe(
      'http://shop.localhost:5173/@doop/open?file=src%2FApp.tsx%3A3%3A5',
    )
  })

  it('asks nothing of a page elsewhere, or of no page', () => {
    expect(openSourceUrl('https://example.com/', at)).toBeUndefined()
    expect(openSourceUrl('http://192.168.1.4:5173/', at)).toBeUndefined()
    expect(openSourceUrl('http://localhost.example.com/', at)).toBeUndefined()
    expect(openSourceUrl('file:///Users/me/app/index.html', at)).toBeUndefined()
    expect(openSourceUrl('not a url', at)).toBeUndefined()
    expect(openSourceUrl(undefined, at)).toBeUndefined()
    expect(isLoopbackUrl(new URL('javascript:alert(1)'))).toBe(false)
  })
})
