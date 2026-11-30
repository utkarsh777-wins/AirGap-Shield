import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AgentGuardPage } from './AgentGuardPage'
import { BroadcastOutputPage } from './BroadcastOutputPage'

it('renders the Agent Guard input, sanitized output and payload inspector', () => {
  const shell = renderToStaticMarkup(<AgentGuardPage/>)
  const text = shell.replace(/<[^>]+>/g, ' ')
  expect(text).toContain('Agent Guard')
  expect(text).toContain('Sample ID screenshot')
  expect(text).toContain('Sanitized output')
  expect(text).toContain('Outbound payload')
  expect(text).toContain('Test Payload with Gemini')
  expect(text).toContain('[REDACTED_AADHAAR]')
  expect(shell).toContain('Fallback: Rules/Demo')
})

it('renders a clean borderless output stage', () => {
  const shell = renderToStaticMarkup(<BroadcastOutputPage/>)
  expect(shell).toContain('data-airgap-output')
  expect(shell).toContain('Waiting for Live Studio output')
})
