/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import React from 'react'
import { StudentsProvider, useStudentsContext } from '../lib/StudentsContext'
import { studentsNeeded } from '../App'

/**
 * The /students listener is shared app-wide and mounted at the router root,
 * so every page load used to read all 492 student documents — including
 * /about, /approvals, /alum-base and /outreach, which never show a row.
 *
 * App.jsx now passes `enabled` per route. These tests pin the two halves of
 * that contract: the flag must actually suppress the read, and omitting it
 * must fall back to the safe (loading) behaviour rather than silently
 * reporting an empty roster.
 */

const useStudentsSpy = vi.hoisted(() => vi.fn())
vi.mock('../lib/useStudents', () => ({
  useStudents: (...args) => {
    useStudentsSpy(...args)
    return { students: [], loading: false }
  },
}))

function Consumer() {
  const { students } = useStudentsContext()
  return <div data-testid="count">{students.length}</div>
}

// This suite has no global cleanup, so unmount between renders.
afterEach(() => cleanup())

describe('StudentsProvider cost gating', () => {
  it('passes enabled:false straight through to the hook', () => {
    useStudentsSpy.mockClear()
    render(<StudentsProvider enabled={false}><Consumer /></StudentsProvider>)
    expect(useStudentsSpy).toHaveBeenCalledWith({ enabled: false })
  })

  it('passes enabled:true on a route that reads rows', () => {
    useStudentsSpy.mockClear()
    render(<StudentsProvider enabled><Consumer /></StudentsProvider>)
    expect(useStudentsSpy).toHaveBeenCalledWith({ enabled: true })
  })

  it('defaults to enabled when the flag is omitted', () => {
    // Fail safe: a caller that forgets the prop gets correct data, just at
    // the old cost — never a silently empty roster.
    useStudentsSpy.mockClear()
    render(<StudentsProvider><Consumer /></StudentsProvider>)
    expect(useStudentsSpy).toHaveBeenCalledWith({ enabled: true })
  })

  it('still provides an array to consumers when disabled', () => {
    const { getByTestId } = render(
      <StudentsProvider enabled={false}><Consumer /></StudentsProvider>,
    )
    // Scoped to this render: earlier renders in this file are still mounted.
    expect(getByTestId('count').textContent).toBe('0')
  })
})

describe('the route list that drives the gate', () => {
  // Imports the REAL function from App.jsx rather than restating it. A copy
  // here would pass while the shipped gate was broken — which is exactly what
  // happened on the first version of this test.
  const ROW_ROUTES = [
    '/roster', '/placed', '/activity', '/admin',
    '/analytics', '/intel', '/remapper',
  ]
  const needed = (p) => studentsNeeded(p)

  it('enables rows on the Dashboard at /', () => {
    // Its own case: '/' is the one route no prefix test can express, so it is
    // the easiest to drop by accident.
    expect(needed('/')).toBe(true)
  })

  it('enables rows on every page that consumes them', () => {
    for (const p of ['/', ...ROW_ROUTES]) expect(needed(p)).toBe(true)
  })

  it('enables rows on nested routes of those pages', () => {
    expect(needed('/analytics/tpo')).toBe(true)
    expect(needed('/admin/team')).toBe(true)
  })

  it('does NOT read students on pages that never show a row', () => {
    for (const p of ['/about', '/approvals', '/alum-base', '/outreach', '/tpo']) {
      expect(needed(p)).toBe(false)
    }
  })

  it('does not match a route that merely shares a prefix', () => {
    expect(needed('/intelligence-report')).toBe(false)
  })
})
