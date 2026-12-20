// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('../lib/AuthContext', () => ({
  useAuth: () => ({ login: vi.fn(), authStatus: 'ready' }),
}))

import LoginPage from '../pages/LoginPage'

afterEach(cleanup)

describe('LoginPage branding', () => {
  it('uses the Placement Committee label and keeps the footer copy dash-free', () => {
    const { container } = render(<LoginPage />)

    expect(container.textContent).toContain('IIFT Delhi · Placement Committee')
    expect(container.querySelector('footer')?.textContent).toBe('I am Batman')
    expect(container.textContent).not.toContain('—')
  })
})
