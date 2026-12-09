import { agentBrandOf, type AgentBrand } from '../../shared/agentBrand'
import { AppIcon, BrandMark, type AppIconBrand } from './ui/brand-mark'
import { DoopMark, Logo } from './Logo'

export function AgentIcon({ size = 13, color }: { name: string; brand?: AgentBrand; size?: number; color?: string }) {
  return <DoopMark size={size} color={color === '#fff' ? '#3a1838' : color} />
}

/* the agent brands that have an app icon of their own; the rest sit on a plain tile */
const AGENT_APP_ICONS: Partial<Record<AgentBrand, AppIconBrand>> = {
  claude: 'claude',
  openai: 'openai',
  cursor: 'cursor',
  gemini: 'gemini',
  github: 'github',
  kimi: 'kimi',
  mistral: 'mistral',
}

/** An agent as an app icon: its brand's own tile and colours (Claude's orange,
 *  ChatGPT's knot on white), Doop's black tile for a Doop agent, and the brand
 *  mark on a plain tile for a client without an icon of its own. */
export function AgentTile({ name, brand, size = 18 }: { name: string; brand?: AgentBrand; size?: number }) {
  const shown = brand ?? agentBrandOf(name)
  if (!shown)
    return (
      <span aria-hidden className="flex-none" style={{ width: size, height: size }}>
        <Logo className="block size-full" />
      </span>
    )
  const app = AGENT_APP_ICONS[shown]
  if (app) return <AppIcon brand={app} size={size} />
  return (
    <span
      aria-hidden
      className="grid flex-none place-items-center bg-white shadow-ring"
      style={{ width: size, height: size, borderRadius: '23%' }}
    >
      <BrandMark brand={shown} size={Math.round(size * 0.56)} color="#111" />
    </span>
  )
}
