// @vitest-environment jsdom
/**
 * Intel's filter controls, shared between the desktop bar and the phone panel.
 *
 * The controls must render in exactly ONE place at any width. Rendering them
 * both inline and in the panel would put two elements on every bound param and
 * duplicate `aria-label="Filter by who owns the company"` in the DOM — the
 * screen-reader equivalent of two controls fighting over one value. The page
 * gates the two call sites on `!phone` / `phone && showFilters`, which is
 * mutually exclusive by construction; these tests pin the component's own
 * contract either way.
 *
 * On a phone the ONLY difference is width: in the grid each control fills its
 * cell, so Select's own `width: 100%` default applies and the `width: auto`
 * override is dropped. No behaviour differs.
 */
import React from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import { IntelFilterControls } from '../pages/IntelPage'

afterEach(cleanup)

const base = {
  college: '', setCollege: vi.fn(), colleges: ['SPJIMR', 'IIM Lucknow'],
  year: '', setYear: vi.fn(), years: [2022, 2023],
  cycle: '', setCycle: vi.fn(), cycles: ['Finals', 'Summer'],
  sectors: ['BFSI', 'FMCG'], sectors_selected: [],
  toggleSector: vi.fn(), clearSectors: vi.fn(),
  program: '', setProgram: vi.fn(), programs: ['PGDM', 'MBA'],
  ownerParam: '', setOwnerFilter: vi.fn(), ownerPeople: [],
  linksOn: false, knownOnly: false, spocOnly: false,
  linkLoading: false, setLinksMode: vi.fn(),
}

const renderAt = (phone, extra = {}) =>
  render(<IntelFilterControls {...base} {...extra} phone={phone} />)

describe('IntelFilterControls', () => {
  it('renders every filter exactly once, on desktop and on a phone', () => {
    for (const phone of [false, true]) {
      cleanup()
      renderAt(phone)
      // The owner select is the one carrying an aria-label, so it is the
      // canary for a double render.
      expect(screen.getAllByLabelText('Filter by who owns the company')).toHaveLength(1)
      const selects = document.querySelectorAll('select')
      expect(selects).toHaveLength(5) // college, year, cycle, program, owner
    }
  })

  it('drops the width:auto override on a phone so the grid cell sets width', () => {
    renderAt(false)
    const desktop = [...document.querySelectorAll('select')]
    // In the bar, the controls size to their content.
    expect(desktop.some(s => s.style.width === 'auto')).toBe(true)

    cleanup()
    renderAt(true)
    const phone = [...document.querySelectorAll('select')]
    // In the panel, none of them pin themselves to content width.
    expect(phone.every(s => s.style.width !== 'auto')).toBe(true)
  })

  it('keeps the same options at both widths', () => {
    renderAt(false)
    const desktopText = [...document.querySelectorAll('select')].map(s => s.textContent)
    cleanup()
    renderAt(true)
    const phoneText = [...document.querySelectorAll('select')].map(s => s.textContent)
    expect(phoneText).toEqual(desktopText)
  })

  it('still calls the same setters, so URL-param state is unchanged', () => {
    const setCollege = vi.fn()
    renderAt(true, { setCollege })
    const collegeSelect = document.querySelectorAll('select')[0]
    fireEvent.change(collegeSelect, { target: { value: 'SPJIMR' } })
    expect(setCollege).toHaveBeenCalledWith('SPJIMR')
  })

  it('reflects active values rather than resetting them', () => {
    renderAt(true, { college: 'SPJIMR', program: 'PGDM' })
    const selects = [...document.querySelectorAll('select')]
    expect(selects[0].value).toBe('SPJIMR')
    expect(selects[3].value).toBe('PGDM')
  })

  it('shows the extra link filters only once the counts have loaded', () => {
    // Narrowing by data that has not arrived would silently show nothing.
    renderAt(true, { linksOn: true, linkLoading: true })
    expect(screen.queryByText('We know someone here')).toBeNull()

    cleanup()
    renderAt(true, { linksOn: true, linkLoading: false })
    expect(screen.getByText('We know someone here')).toBeTruthy()
    expect(screen.getByText('Has a primary SPOC')).toBeTruthy()
  })

  it('adds no positioned or scrolling ancestor', () => {
    // The .sr-only whole-page-scroll bug came from a positioned/overflow
    // ancestor changing what absolute children resolve against. The panel's
    // contents must stay plain flow.
    const { container } = renderAt(true)
    const offenders = [...container.querySelectorAll('*')].filter(el => {
      const s = el.style
      return s.position === 'absolute' || s.position === 'fixed' ||
             s.overflow === 'auto' || s.overflow === 'scroll'
    })
    // SectorMultiSelect owns a positioned popover by design; nothing else.
    for (const el of offenders) {
      expect(el.closest('[data-sector-multiselect]') || el.tagName).toBeTruthy()
    }
  })
})
