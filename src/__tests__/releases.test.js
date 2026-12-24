import { describe, it, expect } from 'vitest'
import { RELEASES, RELEASE_KINDS, formatReleaseDate, findRelease } from '../lib/releases'

describe('release data', () => {
  it('has entries', () => {
    expect(RELEASES.length).toBeGreaterThan(0)
  })

  it('gives every release a version, date, title, kind and notes', () => {
    for (const r of RELEASES) {
      expect(r.version, 'version').toMatch(/^v\d+\.\d+\.\d+$/)
      expect(r.date, `${r.version} date`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(r.title, `${r.version} title`).toBeTruthy()
      expect(Array.isArray(r.notes) && r.notes.length > 0, `${r.version} notes`).toBe(true)
    }
  })

  it('only uses kinds the UI can render a badge for', () => {
    for (const r of RELEASES) {
      expect(RELEASE_KINDS[r.kind], `${r.version} has unknown kind "${r.kind}"`).toBeTruthy()
    }
  })

  it('lists releases newest first', () => {
    const dates = RELEASES.map(r => r.date)
    expect([...dates].sort().reverse()).toEqual(dates)
  })

  it('has no duplicate versions', () => {
    const seen = new Set(RELEASES.map(r => r.version))
    expect(seen.size).toBe(RELEASES.length)
  })

  it('keeps notes free of commit prefixes and internal jargon', () => {
    // These notes are read by committee members, not developers. A leaked
    // "fix(scope):" or a file path means the entry was pasted from a commit
    // rather than written for this audience.
    for (const r of RELEASES) {
      for (const n of r.notes) {
        expect(n, `${r.version}: "${n}"`).not.toMatch(/^(feat|fix|chore|refactor|docs|perf|test)[(:]/i)
        expect(n, `${r.version}: "${n}"`).not.toMatch(/\.(js|jsx|rules)\b/)
      }
    }
  })

  it('writes notes as sentences, not fragments', () => {
    for (const r of RELEASES) {
      for (const n of r.notes) {
        expect(n.length, `${r.version}: too short to be useful`).toBeGreaterThan(30)
        expect(n.trim().endsWith('.'), `${r.version}: "${n}" should end in a full stop`).toBe(true)
      }
    }
  })
})

describe('formatReleaseDate', () => {
  it('renders a readable day-month-year', () => {
    expect(formatReleaseDate('2026-12-25')).toBe('25 Dec 2026')
    expect(formatReleaseDate('2026-08-01')).toBe('1 Aug 2026')
  })

  it('returns empty for anything malformed, rather than "Invalid Date"', () => {
    expect(formatReleaseDate('')).toBe('')
    expect(formatReleaseDate(null)).toBe('')
    expect(formatReleaseDate('25/12/2026')).toBe('')
    expect(formatReleaseDate('2026-13-01')).toBe('')
  })
})

describe('findRelease', () => {
  it('finds a listed release', () => {
    expect(findRelease(RELEASES[0].version)).toBe(RELEASES[0])
  })

  it('returns null for a local build, which is not a release', () => {
    expect(findRelease('dev')).toBeNull()
    expect(findRelease(undefined)).toBeNull()
  })
})
