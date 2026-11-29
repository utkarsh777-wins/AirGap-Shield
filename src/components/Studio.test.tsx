import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Studio } from './Studio'

it('renders the studio shell before capture permissions are requested', () => {
  const shell = renderToStaticMarkup(<Studio />)
  expect(shell.replace(/<[^>]+>/g, '')).toContain('AirGap Shield')
  expect(shell).toContain('Mock Demo Feed')
  expect(shell).toContain('Waiting for detections')
})
