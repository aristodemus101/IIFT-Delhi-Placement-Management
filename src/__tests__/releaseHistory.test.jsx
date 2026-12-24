// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import ReleaseHistory from '../pages/about/ReleaseHistory'
import { RELEASES } from '../lib/releases'

afterEach(cleanup)

const CURRENT = RELEASES[0].version
const OTHER = RELEASES[1]

// Match a release row by its EXACT version. A bare /v1\.1\.1/ also matches
// v1.1.10 and v1.1.11, so the version must be followed by a non-digit (the
// title that comes next in the accessible name).
const rowFor = (version) =>
  screen.getByRole('button', { name: new RegExp(`${version.replace(/\./g, '\\.')}(?!\\d)`) })

describe('ReleaseHistory', () => {
  it('lists every release as a toggle', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    for (const r of RELEASES) {
      expect(rowFor(r.version)).toBeTruthy()
    }
  })

  it('opens the running release so the reader sees what they are on', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    const row = rowFor(CURRENT)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(RELEASES[0].notes[0])).toBeTruthy()
  })

  it('keeps the other releases collapsed', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    const row = rowFor(OTHER.version)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(OTHER.notes[0])).toBeNull()
  })

  it('expands a release when its row is clicked, and collapses it again', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    const row = rowFor(OTHER.version)

    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(OTHER.notes[0])).toBeTruthy()

    fireEvent.click(row)
    expect(row.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(OTHER.notes[0])).toBeNull()
  })

  it('marks only the running release as "Running now"', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    expect(screen.getAllByText('Running now')).toHaveLength(1)
  })

  it('marks nothing as running on a local dev build', () => {
    render(<ReleaseHistory currentVersion="dev" />)
    expect(screen.queryByText('Running now')).toBeNull()
  })

  it('still renders every release on a dev build, all collapsed', () => {
    render(<ReleaseHistory currentVersion="dev" />)
    for (const r of RELEASES) {
      const row = rowFor(r.version)
      expect(row.getAttribute('aria-expanded')).toBe('false')
    }
  })

  it('expand all opens every release, then collapse all closes them', () => {
    render(<ReleaseHistory currentVersion="dev" />)
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }))
    for (const r of RELEASES) {
      expect(screen.getByText(r.notes[0])).toBeTruthy()
    }
    fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }))
    for (const r of RELEASES) {
      expect(screen.queryByText(r.notes[0])).toBeNull()
    }
  })

  it('links each open release to its panel for screen readers', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    const row = rowFor(CURRENT)
    const panelId = row.getAttribute('aria-controls')
    expect(panelId).toBeTruthy()
    expect(document.getElementById(panelId)).toBeTruthy()
  })

  it('links to the GitHub release for technical detail', () => {
    render(<ReleaseHistory currentVersion={CURRENT} />)
    const link = screen.getByRole('link', { name: new RegExp(`Technical detail for ${CURRENT.replace(/\./g, '\\.')}`) })
    expect(link.getAttribute('href')).toContain(`/releases/tag/${CURRENT}`)
    expect(link.getAttribute('rel')).toContain('noopener')
  })
})
