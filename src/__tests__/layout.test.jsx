/**
 * Layout component UI tests.
 *
 * Desktop (>= 900px): inline sidebar pushes content. Expanded = 232px,
 *   collapsed = 72px icon-only. Collapse/expand button in header.
 *
 * Narrow (< 900px): full-width content with a slim top bar containing a
 *   hamburger. Tapping hamburger slides in a 260px overlay sidebar.
 *   Tapping backdrop or navigating closes it.
 */

// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

// ── Mocks ───────────────────────────────────────────────────────────────────

vi.mock('../lib/AuthContext', () => ({
  useAuth: () => ({
    user: { displayName: 'Test Admin', email: 'admin@test.com', photoURL: null, uid: 'uid1' },
    role: 'admin',
    isMasterAdmin: true,
    logout: vi.fn(),
  }),
}))

vi.mock('../lib/usePermissions', () => ({
  usePermissions: () => ({ canAccessPage: () => true }),
}))

vi.mock('../lib/PendingChangesContext', () => ({
  usePendingChanges: () => ({ pendingCount: 2 }),
}))

vi.mock('../lib/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', toggleTheme: vi.fn() }),
}))

vi.mock('../lib/BatchContext', () => ({
  useBatch: () => ({
    selectedYearCode: '27', setSelectedYearCode: vi.fn(),
    selectedProgramme: '', setSelectedProgramme: vi.fn(),
    selectedCampuses: [], setSelectedCampuses: vi.fn(),
    scopedCohorts: ['27-Delhi-IB'],
    activeBatches: [{ id: '27-Delhi-IB' }],
    batchesLoading: false,
    availableCampuses: ['Delhi', 'Kakinada'],
    availableProgrammes: ['IB', 'BA'],
    availableYears: ['27'],
    getCohortCycle: () => 'final',
  }),
}))

vi.mock('../lib/StudentsContext', () => ({
  useStudentsContext: () => ({ students: [], loading: false }),
}))

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom')
  return { ...actual, Outlet: () => <div data-testid="outlet" /> }
})

// ── Helpers ─────────────────────────────────────────────────────────────────

function setViewport(width) {
  Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: width })
  window.dispatchEvent(new Event('resize'))
}

let Layout
beforeEach(async () => {
  // Clear persisted sidebar state so each test starts with expanded sidebar
  localStorage.clear()
  vi.resetModules()
  const mod = await import('../components/Layout.jsx')
  Layout = mod.default
})

afterEach(() => {
  cleanup()
  vi.resetModules()
})

function renderLayout(width) {
  setViewport(width)
  return render(
    <MemoryRouter initialEntries={['/']}>
      <Layout />
    </MemoryRouter>
  )
}

const NAV_COUNT = 13 // admin sees all pages (canAccessPage always true) — Dashboard, Roster, Placed, Activity, Intel, Outreach, Alum Base, Analytics, TPO, Remapper, Approvals, Team Access, About

// ══════════════════════════════════════════════════════════════════════════════
// 1. Desktop (>= 900px) — inline sidebar
// ══════════════════════════════════════════════════════════════════════════════

describe('Desktop layout (>= 900px)', () => {
  it('renders an <aside> sidebar', () => {
    renderLayout(1280)
    expect(document.querySelector('aside')).not.toBeNull()
  })

  it('no overlay sidebar on desktop', () => {
    renderLayout(1280)
    expect(screen.queryByLabelText('Navigation menu')).toBeNull()
  })

  it('no hamburger button on desktop', () => {
    renderLayout(1280)
    expect(screen.queryByLabelText('Open navigation menu')).toBeNull()
  })

  it('sidebar is 232px wide (expanded)', () => {
    renderLayout(1280)
    const aside = document.querySelector('aside')
    expect(aside.style.width).toBe('232px')
  })

  it('all nav links are in the sidebar', () => {
    renderLayout(1280)
    const nav = document.querySelector('aside nav')
    expect(nav.querySelectorAll('a').length).toBe(NAV_COUNT)
  })

  it('renders the outlet', () => {
    renderLayout(1280)
    expect(screen.getByTestId('outlet')).toBeTruthy()
  })

  it('collapse button visible when expanded', () => {
    renderLayout(1280)
    expect(screen.getByTitle('Collapse sidebar')).toBeTruthy()
  })

  it('sidebar collapses to 72px on collapse button click', () => {
    renderLayout(1280)
    fireEvent.click(screen.getByTitle('Collapse sidebar'))
    const aside = document.querySelector('aside')
    expect(aside.style.width).toBe('72px')
  })

  it('expand button appears after collapse', () => {
    renderLayout(1280)
    fireEvent.click(screen.getByTitle('Collapse sidebar'))
    expect(screen.getByTitle('Expand sidebar')).toBeTruthy()
  })

  it('sidebar expands back on expand button click', () => {
    renderLayout(1280)
    fireEvent.click(screen.getByTitle('Collapse sidebar'))
    fireEvent.click(screen.getByTitle('Expand sidebar'))
    const aside = document.querySelector('aside')
    expect(aside.style.width).toBe('232px')
  })

  it('collapsed sidebar still has all nav links', () => {
    renderLayout(1280)
    fireEvent.click(screen.getByTitle('Collapse sidebar'))
    const nav = document.querySelector('aside nav')
    expect(nav.querySelectorAll('a').length).toBe(NAV_COUNT)
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 2. Narrow layout (< 900px) — overlay sidebar
// ══════════════════════════════════════════════════════════════════════════════

describe('Narrow layout (< 900px)', () => {
  it('no inline <aside> before hamburger tap', () => {
    renderLayout(390)
    // The overlay aside is in the DOM but visually off-screen (translateX(-100%))
    // Check no collapse/expand toggle exists (desktop-only)
    expect(screen.queryByTitle('Collapse sidebar')).toBeNull()
    expect(screen.queryByTitle('Expand sidebar')).toBeNull()
  })

  it('hamburger button is visible', () => {
    renderLayout(390)
    expect(screen.getByLabelText('Open navigation menu')).toBeTruthy()
  })

  it('PlacementOS label in top bar', () => {
    renderLayout(390)
    // "PlacementOS" appears in both the top bar and the (hidden) overlay sidebar
    const matches = screen.getAllByText('PlacementOS')
    expect(matches.length).toBeGreaterThanOrEqual(1)
  })

  it('page content (outlet) is always visible', () => {
    renderLayout(390)
    expect(screen.getByTestId('outlet')).toBeTruthy()
  })

  it('overlay sidebar starts hidden (translateX -100%)', () => {
    renderLayout(390)
    const panel = screen.getByLabelText('Navigation menu')
    expect(panel.style.transform).toBe('translateX(-100%)')
  })

  it('overlay sidebar slides in after hamburger tap', () => {
    renderLayout(390)
    fireEvent.click(screen.getByLabelText('Open navigation menu'))
    const panel = screen.getByLabelText('Navigation menu')
    expect(panel.style.transform).toBe('translateX(0)')
  })

  it('backdrop appears after hamburger tap', () => {
    renderLayout(390)
    fireEvent.click(screen.getByLabelText('Open navigation menu'))
    expect(document.querySelector('div[aria-hidden="true"][style*="position: fixed"]')).not.toBeNull()
  })

  it('all nav links are in the overlay panel', () => {
    renderLayout(390)
    fireEvent.click(screen.getByLabelText('Open navigation menu'))
    const panel = screen.getByLabelText('Navigation menu')
    expect(panel.querySelectorAll('a').length).toBe(NAV_COUNT)
  })

  it('overlay closes when backdrop is clicked', () => {
    renderLayout(390)
    fireEvent.click(screen.getByLabelText('Open navigation menu'))
    // The backdrop is a fixed-position div with aria-hidden and z-index:40.
    // Multiple elements have aria-hidden (SVG icons) so use a specific style attribute.
    const backdrop = document.querySelector('div[aria-hidden="true"][style*="position: fixed"]')
    expect(backdrop).not.toBeNull()
    fireEvent.click(backdrop)
    const panel = screen.getByLabelText('Navigation menu')
    expect(panel.style.transform).toBe('translateX(-100%)')
  })

  it('overlay panel is 260px wide', () => {
    renderLayout(390)
    const panel = screen.getByLabelText('Navigation menu')
    expect(panel.style.width).toBe('260px')
  })

  it('close button in overlay panel closes it', () => {
    renderLayout(390)
    fireEvent.click(screen.getByLabelText('Open navigation menu'))
    fireEvent.click(screen.getByLabelText('Close navigation menu'))
    const panel = screen.getByLabelText('Navigation menu')
    expect(panel.style.transform).toBe('translateX(-100%)')
  })

  it('pending count badge visible in top bar', () => {
    renderLayout(390)
    // pendingCount = 2 in mock
    const topBar = document.querySelector('div[style*="height: 48px"]')
    expect(topBar.textContent).toContain('2')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 3. Breakpoint boundary
// ══════════════════════════════════════════════════════════════════════════════

describe('Breakpoint boundary', () => {
  it('width 899 shows hamburger (narrow)', () => {
    renderLayout(899)
    expect(screen.getByLabelText('Open navigation menu')).toBeTruthy()
  })

  it('width 900 shows inline sidebar (desktop)', () => {
    renderLayout(900)
    expect(document.querySelector('aside')).not.toBeNull()
    expect(screen.queryByLabelText('Open navigation menu')).toBeNull()
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// 4. Self-scrolling pages — the outlet must be a flex column they can fill
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Some pages own their own scrolling: their root is
 * `display:flex; flexDirection:column; height:100%` with an inner
 * `flex:1; overflow:auto` scroller (the table/list), plus a header and filter
 * bar pinned with `flexShrink:0`.
 *
 * Such a page needs the OUTLET to be a bounded flex column. With the default
 * `overflow:auto` and no `display:flex`, its `height:100%` resolves against an
 * auto-height box — the inner scroller never gets a bounded height, content
 * grows the outlet, and the ENTIRE page scrolls (sidebar and header included)
 * instead of just the table.
 *
 * Intel was built this way but was missing from SELF_SCROLLING, so it scrolled
 * the whole page. These tests pin the contract for every such route.
 */
describe('Self-scrolling page outlet', () => {
  function renderAt(pathname, width = 1280) {
    setViewport(width)
    return render(
      <MemoryRouter initialEntries={[pathname]}>
        <Layout />
      </MemoryRouter>
    )
  }

  const outletBox = () => screen.getByTestId('outlet').parentElement

  it.each(['/alum-base', '/intel'])(
    '%s gets a bounded flex column, not a scroll container',
    (route) => {
      renderAt(route)
      const s = outletBox().style
      expect(s.display).toBe('flex')
      expect(s.flexDirection).toBe('column')
      // hidden, so the page itself never scrolls — the page's own inner
      // container is what scrolls.
      expect(s.overflow).toBe('hidden')
      expect(s.minHeight).toBe('0px')
    }
  )

  it('a trailing slash still matches', () => {
    renderAt('/intel/')
    expect(outletBox().style.overflow).toBe('hidden')
  })

  it('ordinary pages keep the default scrolling outlet', () => {
    renderAt('/roster')
    const s = outletBox().style
    expect(s.overflow).toBe('auto')
    expect(s.display).not.toBe('flex')
  })
})
