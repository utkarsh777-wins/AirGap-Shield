import { useState } from 'react'
import { Moon, Sun } from 'lucide-react'

export function ThemeToggle() {
  const [theme, setTheme] = useState(() => typeof document !== 'undefined'
    && document.documentElement.dataset.theme === 'light' ? 'light' : 'dark')
  const nextTheme = theme === 'light' ? 'dark' : 'light'
  const Icon = nextTheme === 'light' ? Sun : Moon

  function toggle() {
    document.documentElement.dataset.theme = nextTheme
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', nextTheme === 'light' ? '#F6F1E7' : '#090b0e')
    try { localStorage.setItem('xcrypt-ui-theme', nextTheme) } catch { /* The current tab can still switch themes. */ }
    setTheme(nextTheme)
  }

  return <button type="button" className="theme-toggle" onClick={toggle} aria-label={'Switch to ' + nextTheme + ' mode'}>
    <Icon aria-hidden="true"/>{nextTheme === 'light' ? 'Light' : 'Dark'}
  </button>
}
