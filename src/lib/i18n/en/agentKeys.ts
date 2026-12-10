/** The "Agent keys" pane of /settings: minting and revoking MCP bearer keys. */
export const agentKeys = {
  loadFailed: 'Your keys could not be loaded',
  createFailed: 'That key could not be created',
  revokeFailed: 'That key could not be revoked',

  newKeyRow: 'New key',
  creating: 'Creating…',
  createKey: 'Create key',
  namePlaceholder: 'What will use it, e.g. mastra-prod',
  nameAria: 'Agent key name',

  yourNewKey: 'Your new key',
  copyNow: 'Copy it now. It won’t be shown again.',
  headlessConfigLabel: 'MCP config for a headless client',

  revokeAria: 'Revoke {name}',
  revoke: 'Revoke',
  createdLastUsed: 'created {created} · last used {used}',
  createdNeverUsed: 'created {created} · never used',
  noKeysRow: 'No keys yet',

  revokeConfirmTitle: 'Revoke “{name}”?',
  revokeConfirmDescription: 'Agents using it lose access immediately.',
  revokeConfirm: 'Revoke key',

  /* Other Doop accounts linked here (src/components/LinkedAccounts.tsx) */
  linkedTitle: 'Other Zoop accounts',
  linkedLede:
    'Link your accounts on other Zoop servers, such as a team’s own server or a second account. Agents connected here then reach them all through this one connection.',
  linkedServer: 'Server address',
  linkedLink: 'Link account',
  linkedLinking: 'Opening…',
  linkedOpened: 'Approve the link on {host}, then come back here.',
  linkedNone: 'None linked',
  linkedSince: '{host} · linked {time}',
  linkedUnlink: 'Unlink',
  linkedUnlinkAria: 'Unlink {name}',
  linkedUnlinkTitle: 'Unlink {name}?',
  linkedUnlinkDescription: 'Agents connected here stop reaching this account. Nothing on that server is deleted.',
  linkedLoadFailed: 'The linked accounts could not be loaded.',
  linkedFailed: 'The account could not be linked.',
  linkedSuggest: 'Open in this window',
  linkedSuggestLink: 'Link {name}',
  connectedTitle: 'Connected agents',
  connectedLoadFailed: 'Your connected agents could not be loaded',
  connectedDisconnectFailed: 'That agent could not be disconnected',
  connectedUsed: 'connected {connected} · last used {used}',
  disconnect: 'Disconnect',
  disconnectAria: 'Disconnect {name}',
  noConnectedRow: 'None connected',
  disconnectConfirmTitle: 'Disconnect “{name}”?',
  disconnectConfirmDescription:
    'Its access and refresh tokens stop working immediately. To use it again, connect it again and approve it.',
  disconnectConfirm: 'Disconnect',
} as const
