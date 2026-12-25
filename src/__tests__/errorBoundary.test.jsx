// @vitest-environment jsdom
/**
 * The net for render-time failures. Before this existed, a throw in any page
 * component unmounted the whole tree and left a blank white page — during a
 * live import, indistinguishable from the app being down.
 */
import React from 'react'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import ErrorBoundary from '../components/ErrorBoundary'

afterEach(cleanup)

function Boom({ message = 'kaboom' }) { throw new Error(message) }
function Fine() { return <div>children rendered</div> }

describe('ErrorBoundary', () => {
  beforeEach(() => {
    // React logs caught errors to console.error; silence it so a passing
    // suite is not full of red noise.
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('renders children untouched when nothing throws', () => {
    render(<ErrorBoundary><Fine /></ErrorBoundary>)
    expect(screen.getByText('children rendered')).toBeTruthy()
  })

  it('shows a readable message instead of a blank page when a child throws', () => {
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByText('Something broke on this page')).toBeTruthy()
  })

  it('reassures the user their data is safe', () => {
    // The thing a committee member needs to know mid-import is whether they
    // just lost a record. They did not.
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByText(/data is safe/i)).toBeTruthy()
  })

  it('exposes the error as an alert for assistive tech', () => {
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('offers a reload as the way out', () => {
    render(<ErrorBoundary><Boom /></ErrorBoundary>)
    expect(screen.getByRole('button', { name: /reload the page/i })).toBeTruthy()
  })

  it('surfaces the message so a bug report can be specific', () => {
    render(<ErrorBoundary><Boom message="firestore: permission-denied" /></ErrorBoundary>)
    expect(screen.getByText(/permission-denied/)).toBeTruthy()
  })

  it('keeps the technical detail collapsed by default', () => {
    const { container } = render(<ErrorBoundary><Boom /></ErrorBoundary>)
    const details = container.querySelector('details')
    expect(details).toBeTruthy()
    expect(details.hasAttribute('open')).toBe(false)
  })

  it('logs the error so it is not swallowed silently', () => {
    render(<ErrorBoundary><Boom message="trace me" /></ErrorBoundary>)
    expect(console.error).toHaveBeenCalled()
  })
})
