import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Studio } from './Studio'

it('renders the broadcast studio shell before capture permissions are requested', () => {
  const shell = renderToStaticMarkup(<Studio />)
  expect(shell.replace(/<[^>]+>/g, '')).toContain('AirGap Shield')
  expect(shell).not.toContain('Demo Feed')
  expect(shell).toContain('Start Webcam')
  expect(shell).toContain('Share Screen')
  expect(shell).toContain('Gaming')
  expect(shell).toContain('Content Studio')
  expect(shell).toContain('Broadcast Output')
  expect(shell).toContain('Waiting for detections')
})
