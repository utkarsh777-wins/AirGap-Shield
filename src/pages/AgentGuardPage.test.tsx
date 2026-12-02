import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentGuardPage } from './AgentGuardPage'

it('renders the XCrypt Agent inputs, default policy and sanitized output', () => {
  const shell = renderToStaticMarkup(<AgentGuardPage/>)
  const text = shell.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  expect(text).toContain('XCrypt Agent')
  expect(text).toContain('Load Test Case')
  expect(text).toContain('Sanitized output')
  expect(text).toContain('Outbound payload')
  expect(text).toContain('Ctrl+V')
  expect(text).toContain('Ready to scan')
  expect(text).toContain('Blocklist')
  expect(text).toContain('Allowlist')
  expect(shell).toMatch(/<input type="checkbox" checked=""\/>Blur faces/)
  expect(text).not.toMatch(/Live Studio|Content Studio|Gaming|Broadcast Output/)
})
