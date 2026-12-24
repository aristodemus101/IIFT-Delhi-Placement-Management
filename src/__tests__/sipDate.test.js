/**
 * DOP parsing for the SIP import.
 *
 * A placement date is a CALENDAR DATE, not an instant. Routing it through a
 * JS Date makes it timezone-sensitive: `new Date("27 July 2026")` is UTC
 * midnight, which reads as the 27th via getDate() in IST but the 26th via
 * toISOString(). The existing 2028 records were written a day early that way,
 * and a re-import would have "corrected" 190 rows by shifting them again.
 *
 * These assertions pin the string-parsing behaviour so the bug cannot return.
 * The logic is duplicated here from scripts/importSip2028.mjs because the
 * script is an ESM entry point that connects to Firestore on import.
 */
import { describe, it, expect } from 'vitest'

const MONTH_NAMES = { jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12 }
const clean = v => (v == null ? '' : String(v).trim())

function excelDateToIsoDate(v) {
  const s = clean(v)
  if (!s) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = /^(\d{1,2})[-/ ]+([A-Za-z]+)[-/ ]+(\d{2,4})$/.exec(s)
  if (m) {
    const day = Number(m[1])
    const mon = MONTH_NAMES[m[2].slice(0,3).toLowerCase()]
    let year = Number(m[3]); if (year < 100) year += 2000
    if (mon && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2,'0')}-${String(day).padStart(2,'0')}`
    }
  }
  const n = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s)
  if (n) {
    const day = Number(n[1]), mon = Number(n[2]), year = Number(n[3])
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${year}-${String(mon).padStart(2,'0')}-${String(day).padStart(2,'0')}`
    }
  }
  return ''
}

describe('SIP DOP parsing', () => {
  it('reads the COMBINED sheet format exactly as written', () => {
    expect(excelDateToIsoDate('25-June-2026')).toBe('2026-06-25')
    expect(excelDateToIsoDate('27-July-2026')).toBe('2026-07-27')
    expect(excelDateToIsoDate('1-Dec-2026')).toBe('2026-12-01')
  })

  it('does NOT shift the day — the bug that wrote 190 records a day early', () => {
    // Every one of these was stored as the previous day in production.
    expect(excelDateToIsoDate('27-July-2026')).not.toBe('2026-07-26')
    expect(excelDateToIsoDate('28-July-2026')).not.toBe('2026-07-27')
    expect(excelDateToIsoDate('4-August-2026')).toBe('2026-08-04')
  })

  it('passes ISO dates through untouched', () => {
    expect(excelDateToIsoDate('2026-07-27')).toBe('2026-07-27')
  })

  it('accepts day-first numeric dates', () => {
    expect(excelDateToIsoDate('25/06/2026')).toBe('2026-06-25')
    expect(excelDateToIsoDate('1-12-2026')).toBe('2026-12-01')
  })

  it('handles two-digit years', () => {
    expect(excelDateToIsoDate('25-Jun-26')).toBe('2026-06-25')
  })

  it('returns empty for anything it cannot read, rather than guessing', () => {
    expect(excelDateToIsoDate('')).toBe('')
    expect(excelDateToIsoDate(null)).toBe('')
    expect(excelDateToIsoDate('not a date')).toBe('')
    expect(excelDateToIsoDate('32-June-2026')).toBe('')
    expect(excelDateToIsoDate('25-Smarch-2026')).toBe('')
  })

  it('is independent of the machine timezone', () => {
    // The parse never constructs a Date, so there is nothing to shift. Proven
    // across timezones in the shell; asserted here as pure string behaviour.
    const out = excelDateToIsoDate('27-July-2026')
    expect(out).toBe('2026-07-27')
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })
})
