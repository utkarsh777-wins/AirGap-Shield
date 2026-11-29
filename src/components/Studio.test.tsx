import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Studio } from './Studio'

it('renders the studio shell before capture permissions are requested', () => {
  expect(renderToStaticMarkup(<Studio />)).toContain('AirGap Shield')
})
