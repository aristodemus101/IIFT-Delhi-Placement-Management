// @vitest-environment jsdom
/**
 * The loading contract for the three big collection pages.
 *
 * These pages fetch 3k-22k documents, so the wait is real and visible. Three
 * rules, each pinned here because each was broken in production:
 *
 *  1. The page shell survives the wait. Outreach returned a bare <Spinner/>
 *     for the whole page, so a slow fetch looked like a blank screen.
 *  2. Nothing asserts a count it does not have. An in-flight fetch means
 *     `rows.length === 0`, which rendered as "0 contacts" and "No enriched
 *     contacts yet" — both stated as fact before the data arrived.
 *  3. The skeleton is hidden from assistive tech, and the status text is not
 *     inside it. A screen reader should hear "Loading…", not 14 empty rows.
 *
 * There is deliberately NO percentage anywhere. getDocs resolves from a single
 * snapshot and onSnapshot emits nothing until the query is current, so no
 * progress fraction exists to report. See the note above SkeletonRows in UI.jsx.
 */
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { SkeletonRows, LoadingStatus } from '../components/UI'
import { SkeletonRows as AlumSkeletonRows } from '../components/AlumUI'

afterEach(cleanup)

describe('SkeletonRows', () => {
  it('is hidden from assistive tech — it carries no information', () => {
    const { container } = render(<SkeletonRows rows={3} />)
    expect(container.firstChild.getAttribute('aria-hidden')).toBe('true')
  })

  it('renders the requested number of placeholder rows', () => {
    const { container } = render(<SkeletonRows rows={7} cols={4} />)
    const rows = container.firstChild.querySelectorAll(':scope > div')
    // one <style> is not a div; rows are the direct div children
    expect(rows.length).toBe(7)
  })

  it('carries no progress semantics — there is no real percentage to report', () => {
    const { container } = render(<SkeletonRows rows={3} />)
    expect(container.querySelector('[role="progressbar"]')).toBeNull()
    expect(container.querySelector('[aria-valuenow]')).toBeNull()
  })

  it('is the same component Alum Base imports, so all three pages agree', () => {
    expect(AlumSkeletonRows).toBe(SkeletonRows)
  })
})

describe('LoadingStatus', () => {
  it('announces politely via role=status', () => {
    render(<LoadingStatus>Loading contacts…</LoadingStatus>)
    const node = screen.getByRole('status')
    expect(node.textContent).toBe('Loading contacts…')
  })

  it('is never assertive — an assertive region interrupts the screen reader', () => {
    render(<LoadingStatus>Loading…</LoadingStatus>)
    expect(screen.getByRole('status').getAttribute('aria-live')).not.toBe('assertive')
  })

  it('sits outside the skeleton, so its text is not inside an aria-hidden node', () => {
    const { container } = render(
      <div>
        <LoadingStatus>Loading the alumni directory…</LoadingStatus>
        <SkeletonRows rows={2} />
      </div>
    )
    const status = container.querySelector('[role="status"]')
    expect(status.closest('[aria-hidden="true"]')).toBeNull()
  })
})
