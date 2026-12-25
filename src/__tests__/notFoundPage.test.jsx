// @vitest-environment jsdom
/**
 * Catch-all route. Without it, a mistyped or stale URL rendered an empty
 * Outlet: shell and nav present, content area blank, nothing explaining why.
 */
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import NotFoundPage from '../pages/NotFoundPage'

afterEach(cleanup)

const at = path => render(
  <MemoryRouter initialEntries={[path]}><NotFoundPage /></MemoryRouter>,
)

describe('NotFoundPage', () => {
  it('says plainly that there is no page here', () => {
    at('/nope')
    expect(screen.getByText('There is no page here')).toBeTruthy()
  })

  it('shows the path that failed, since most of these are a typo or old link', () => {
    at('/rooster')
    expect(screen.getByText('/rooster')).toBeTruthy()
  })

  it('offers a way back rather than leaving the user stranded', () => {
    at('/nope')
    expect(screen.getByRole('button', { name: /dashboard/i })).toBeTruthy()
  })

  it('handles a deep path', () => {
    at('/intel/company/does-not-exist')
    expect(screen.getByText('/intel/company/does-not-exist')).toBeTruthy()
  })
})
