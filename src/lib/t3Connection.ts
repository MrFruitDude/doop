/**
 * Connect AI → T3 Code. T3 Code keeps one MCP list per machine and hands it to
 * every agent it runs there (Claude, Codex, OpenCode and the rest); with its MCP
 * gateway on, T3 itself signs in to an HTTP server and keeps the token, so no
 * agent's config holds it. T3 has no link that adds a server, but it opens a
 * prompt in a new thread (`t3code://new?prompt=`, sent only when the person
 * presses Send), and its own agent can add the server on this machine and on
 * every machine linked with full access (`t3_mcp_server_update`, once per
 * `environmentId`). So Doop hands T3 that prompt.
 */

/** T3's rule for a server's name: a lowercase letter, then letters, digits, `-` or `_`, at most 48. */
const T3_SERVER_NAME = /^[a-z][a-z0-9_-]{0,47}$/

/**
 * The name Doop asks T3 to give this server: `doop` for doop.design, else
 * `doop-` and what tells the host apart (`doop.lumomeals.com` → `doop-lumomeals`),
 * so a team on its own server sits beside doop.design rather than replacing it.
 */
export function t3ServerName(mcpUrl: string): string {
  let host: string
  try {
    host = new URL(mcpUrl).hostname.toLowerCase()
  } catch {
    return 'doop'
  }
  const labels = host.split('.').filter(Boolean)
  /* the top-level domain says nothing on its own (doop.design, x.com) */
  const named = labels.length > 1 ? labels.slice(0, -1) : labels
  const rest = named
    .filter((label) => label !== 'www' && label !== 'doop')
    .join('-')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
  const name = rest ? `doop-${rest}`.slice(0, 48).replace(/-$/, '') : 'doop'
  return T3_SERVER_NAME.test(name) ? name : 'doop'
}

/** What T3's agent is asked to do: add the server, without a key, on every machine it can reach. */
export function t3SetupPrompt(mcpUrl: string, name = t3ServerName(mcpUrl)): string {
  return [
    `Add the Doop MCP server to T3 Code on this machine and on every machine I have linked. Doop is at ${mcpUrl}`,
    '',
    '1. List my linked environments with t3_environment_links. Include this machine.',
    `2. For each one, read its servers with t3_mcp_servers_read. If it already has a server at ${mcpUrl}, leave it. Otherwise call t3_mcp_server_update with that environmentId, name "${name}" and server { "url": "${mcpUrl}" }. Add no headers and no key: Doop signs in through T3's MCP gateway.`,
    '3. Tell me which machines got it and which refused. A machine linked without full access cannot change its settings; say so for each one.',
    `4. Remind me to turn on Settings → Labs → MCP gateway on each machine, then sign in to ${name} under Settings → MCP servers.`,
  ].join('\n')
}

/** The link that opens T3 Code on a new thread holding the prompt; nothing runs until Send. */
export function t3PromptLink(prompt: string): string {
  /* %20, not URLSearchParams' +, which a handler that decodes with decodeURIComponent keeps */
  return `t3code://new?prompt=${encodeURIComponent(prompt)}`
}
