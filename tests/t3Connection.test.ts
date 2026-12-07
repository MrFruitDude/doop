import { describe, expect, it } from 'vitest'
import { t3PromptLink, t3ServerName, t3SetupPrompt } from '../src/lib/t3Connection'

describe('t3ServerName', () => {
  it.each([
    ['https://doop.design/mcp', 'doop'],
    ['https://www.doop.design/mcp', 'doop'],
    ['https://doop.lumomeals.com/mcp', 'doop-lumomeals'],
    ['https://design.acme.co.uk/mcp', 'doop-design-acme-co'],
    ['http://localhost:4300/mcp', 'doop-localhost'],
    ['https://agenthub.tail160a73.ts.net:8447/mcp', 'doop-agenthub-tail160a73-ts'],
    ['not a url', 'doop'],
  ])('%s is %s', (url, name) => expect(t3ServerName(url)).toBe(name))

  it('keeps to T3’s rule for a name', () => {
    for (const url of ['https://x.example/mcp', `https://${'a'.repeat(60)}.example/mcp`, 'http://127.0.0.1:4300/mcp']) {
      expect(t3ServerName(url)).toMatch(/^[a-z][a-z0-9_-]{0,47}$/)
    }
  })
})

describe('t3SetupPrompt', () => {
  it('asks for the server by URL on every linked machine, with no key', () => {
    const prompt = t3SetupPrompt('https://doop.lumomeals.com/mcp')
    expect(prompt).toContain('t3_environment_links')
    expect(prompt).toContain('t3_mcp_servers_read')
    expect(prompt).toContain('name "doop-lumomeals" and server { "url": "https://doop.lumomeals.com/mcp" }')
    expect(prompt).toContain('Add no headers and no key')
    expect(prompt).toContain('Settings → Labs → MCP gateway')
  })
})

describe('t3PromptLink', () => {
  it('encodes the prompt whole, spaces as %20', () => {
    const link = t3PromptLink('add Doop & sign in\n2. next')
    expect(link).toBe('t3code://new?prompt=add%20Doop%20%26%20sign%20in%0A2.%20next')
  })
})
