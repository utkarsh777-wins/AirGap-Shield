import { icons as I } from './icons'

/**
 * Compact workspace switcher shared by the studio and Agent Guard headers.
 * Plain anchors keep the header usable in the static-render unit test and in
 * the PWA, where a full navigation is cheap because the shell is precached.
 */
export function RouteSwitch({ active }: { active: 'studio' | 'agent' }) {
  return <nav className="route-switch" aria-label="Workspace">
    <a href="/studio" aria-current={active === 'studio' ? 'page' : undefined}>
      <I.Radio/><span className="route-label">Live Studio</span>
    </a>
    <a href="/agent" aria-current={active === 'agent' ? 'page' : undefined}>
      <I.Bot/><span className="route-label">Agent Guard</span>
    </a>
  </nav>
}
