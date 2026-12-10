import type { Catalog } from '..'

export const agentKeys: Catalog['agentKeys'] = {
  loadFailed: 'Não foi possível carregar suas chaves',
  createFailed: 'Não foi possível criar essa chave',
  revokeFailed: 'Não foi possível revogar essa chave',

  newKeyRow: 'Nova chave',
  creating: 'Criando…',
  createKey: 'Criar chave',
  namePlaceholder: 'O que vai usá-la, ex.: mastra-prod',
  nameAria: 'Nome da chave de agente',

  yourNewKey: 'Sua nova chave',
  copyNow: 'Copie agora. Ela não será mostrada de novo.',
  headlessConfigLabel: 'Configuração MCP para um cliente sem interface',

  revokeAria: 'Revogar {name}',
  revoke: 'Revogar',
  createdLastUsed: 'criada {created} · usada por último {used}',
  createdNeverUsed: 'criada {created} · nunca usada',
  noKeysRow: 'Nenhuma chave ainda',

  revokeConfirmTitle: 'Revogar “{name}”?',
  revokeConfirmDescription: 'Os agentes que a usam perdem o acesso na hora.',
  revokeConfirm: 'Revogar chave',

  linkedTitle: 'Outras contas Zoop',
  linkedLede:
    'Vincule suas contas em outros servidores Zoop, como o servidor próprio de uma equipe ou uma segunda conta. Os agentes conectados aqui alcançam todas por esta única conexão.',
  linkedServer: 'Endereço do servidor',
  linkedLink: 'Vincular conta',
  linkedLinking: 'Abrindo…',
  linkedOpened: 'Aprove o vínculo em {host} e volte aqui.',
  linkedNone: 'Nenhuma vinculada',
  linkedSince: '{host} · vinculada {time}',
  linkedUnlink: 'Desvincular',
  linkedUnlinkAria: 'Desvincular {name}',
  linkedUnlinkTitle: 'Desvincular {name}?',
  linkedUnlinkDescription: 'Os agentes conectados aqui deixam de alcançar esta conta. Nada naquele servidor é apagado.',
  linkedLoadFailed: 'Não foi possível carregar as contas vinculadas.',
  linkedFailed: 'Não foi possível vincular a conta.',
  linkedSuggest: 'Abertas nesta janela',
  linkedSuggestLink: 'Vincular {name}',
  connectedTitle: 'Agentes conectados',
  connectedLoadFailed: 'Não foi possível carregar seus agentes conectados',
  connectedDisconnectFailed: 'Não foi possível desconectar esse agente',
  connectedUsed: 'conectado {connected} · último uso {used}',
  disconnect: 'Desconectar',
  disconnectAria: 'Desconectar {name}',
  noConnectedRow: 'Nenhum conectado',
  disconnectConfirmTitle: 'Desconectar “{name}”?',
  disconnectConfirmDescription:
    'Os tokens de acesso e de atualização dele deixam de funcionar na hora. Para usá-lo de novo, conecte-o e aprove outra vez.',
  disconnectConfirm: 'Desconectar',
}
