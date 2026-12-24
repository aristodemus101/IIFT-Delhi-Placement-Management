// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'

// Mock the virtual PWA module so the component is testable outside a real SW.
// needRefresh state is controllable per test via a module-level holder.
const state = { needRefresh: true, updateSpy: vi.fn(() => Promise.resolve()), setNeedRefresh: vi.fn() }
// Captures the options the component passes, so the onNeedRefresh callback can
// be invoked the way the real plugin would.
let swOpts = null
vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: (opts) => {
    swOpts = opts
    return {
      needRefresh: [state.needRefresh, state.setNeedRefresh],
      updateServiceWorker: state.updateSpy,
    }
  },
}))

import PwaUpdatePrompt from '../PwaUpdatePrompt.jsx'

describe('PwaUpdatePrompt', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    state.needRefresh = true
    state.updateSpy = vi.fn(() => Promise.resolve())
    state.setNeedRefresh = vi.fn()
    swOpts = null
    sessionStorage.clear()
  })
  afterEach(() => { vi.useRealTimers(); cleanup() })

  it('renders the banner when a refresh is needed', () => {
    render(<PwaUpdatePrompt />)
    expect(screen.getByText('A new version is available.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy()
  })

  it('renders nothing when no refresh is needed', () => {
    state.needRefresh = false
    render(<PwaUpdatePrompt />)
    expect(screen.queryByText('A new version is available.')).toBeNull()
  })

  it('Reload calls updateServiceWorker(true)', () => {
    render(<PwaUpdatePrompt />)
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(state.updateSpy).toHaveBeenCalledWith(true)
  })

  it('reloads when the new SW takes control (controllerchange) — not on a blind timer', () => {
    const reloadSpy = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, reload: reloadSpy }, writable: true })
    // Capture the controllerchange listener the component registers.
    let controllerChangeCb = null
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { addEventListener: (ev, cb) => { if (ev === 'controllerchange') controllerChangeCb = cb } },
      configurable: true,
    })
    render(<PwaUpdatePrompt />)
    fireEvent.click(screen.getByRole('button', { name: /Reload/ }))
    expect(reloadSpy).not.toHaveBeenCalled()      // waits for the SW, not an immediate/short timer
    vi.advanceTimersByTime(1500)
    expect(reloadSpy).not.toHaveBeenCalled()      // the old blind 1.5s reload is gone
    controllerChangeCb()                          // new SW claims the page
    expect(reloadSpy).toHaveBeenCalledTimes(1)    // reload happens exactly then
  })

  it('falls back to a reload after 10s only if controllerchange never fires', () => {
    const reloadSpy = vi.fn()
    Object.defineProperty(window, 'location', { value: { ...window.location, reload: reloadSpy }, writable: true })
    Object.defineProperty(navigator, 'serviceWorker', {
      value: { addEventListener: () => {} }, // never fires controllerchange
      configurable: true,
    })
    render(<PwaUpdatePrompt />)
    fireEvent.click(screen.getByRole('button', { name: /Reload/ }))
    vi.advanceTimersByTime(9999)
    expect(reloadSpy).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(reloadSpy).toHaveBeenCalledTimes(1)    // last-resort safety net
  })

  it('Reload button shows a reloading state after click', () => {
    state.updateSpy = vi.fn(() => new Promise(() => {}))
    render(<PwaUpdatePrompt />)
    fireEvent.click(screen.getByRole('button', { name: 'Reload' }))
    expect(screen.getByRole('button', { name: 'Reloading…' })).toBeTruthy()
  })

  it('dismiss (×) clears needRefresh', () => {
    render(<PwaUpdatePrompt />)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(state.setNeedRefresh).toHaveBeenCalledWith(false)
  })

  // ── Silent update on arrival ───────────────────────────────────────────────
  // The "hasn't opened the site in weeks" case: the browser finds the new SW a
  // second or two after load, when there is no work to lose, so it is applied
  // without making the user read a banner first.
  describe('silent update for a just-arrived visitor', () => {
    const mockSw = () => {
      const reloadSpy = vi.fn()
      Object.defineProperty(window, 'location', {
        value: { ...window.location, reload: reloadSpy }, writable: true,
      })
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { addEventListener: () => {} }, configurable: true,
      })
      return reloadSpy
    }

    it('applies the update itself when it arrives right after load', () => {
      mockSw()
      vi.spyOn(performance, 'now').mockReturnValue(1200)   // 1.2s in
      render(<PwaUpdatePrompt />)
      swOpts.onNeedRefresh()
      expect(state.updateSpy).toHaveBeenCalledWith(true)
    })

    it('does NOT auto-apply mid-session, so unsaved work is never discarded', () => {
      mockSw()
      vi.spyOn(performance, 'now').mockReturnValue(60_000)  // a minute in
      render(<PwaUpdatePrompt />)
      swOpts.onNeedRefresh()
      expect(state.updateSpy).not.toHaveBeenCalled()        // banner instead
    })

    it('attempts the silent path only once per tab, so it cannot reload-loop', () => {
      mockSw()
      vi.spyOn(performance, 'now').mockReturnValue(500)
      render(<PwaUpdatePrompt />)
      swOpts.onNeedRefresh()
      expect(state.updateSpy).toHaveBeenCalledTimes(1)
      state.updateSpy.mockClear()
      swOpts.onNeedRefresh()                                 // e.g. after a failed handover
      expect(state.updateSpy).not.toHaveBeenCalled()
    })

    it('still shows the banner when the silent attempt is already spent', () => {
      mockSw()
      sessionStorage.setItem('pos.swSilentUpdateTried', '1')
      vi.spyOn(performance, 'now').mockReturnValue(500)
      render(<PwaUpdatePrompt />)
      swOpts.onNeedRefresh()
      expect(state.updateSpy).not.toHaveBeenCalled()
      expect(screen.getByText('A new version is available.')).toBeTruthy()
    })
  })
})
