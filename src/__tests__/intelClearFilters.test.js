/**
 * Clearing filters must not change the VIEW.
 *
 * `clearFilters` used to call `setSearchParams({})`, which dropped every
 * param — including `view`. Anyone in Cards or Benchmark view was silently
 * snapped back to the table. Reproduced on production before the fix:
 *   ?view=cards&college=SPJIMR  ->  ""
 * Barely noticeable on a desktop; a trap on a phone, where Cards is the
 * readable view and the filter panel makes Clear far easier to reach.
 *
 * This pins the param algebra the page performs.
 */
import { describe, it, expect } from 'vitest'

const P = { search: 'q', view: 'view' }

// The exact transform clearFilters applies to the existing params.
function clearKeepingView(searchString) {
  const prev = new URLSearchParams(searchString)
  const keep = new URLSearchParams()
  const view = prev.get(P.view)
  if (view) keep.set(P.view, view)
  return keep.toString()
}

describe('clearFilters param handling', () => {
  it('keeps the view when one is set', () => {
    expect(clearKeepingView('view=cards&college=SPJIMR&year=2022'))
      .toBe('view=cards')
  })

  it('drops every actual filter', () => {
    const out = new URLSearchParams(
      clearKeepingView('view=cards&college=SPJIMR&year=2022&cycle=Finals&sector=FMCG&program=PGDM&owner=me&links=1&iift=gap&q=kpmg')
    )
    for (const k of ['college','year','cycle','sector','program','owner','links','iift','q']) {
      expect(out.get(k)).toBeNull()
    }
    expect(out.get('view')).toBe('cards')
  })

  it('stays empty when no view is set', () => {
    expect(clearKeepingView('college=SPJIMR&year=2022')).toBe('')
  })

  it('preserves a non-default view other than cards', () => {
    expect(clearKeepingView('view=benchmark&sector=BFSI')).toBe('view=benchmark')
  })
})

describe('panel filter count', () => {
  // Only filters INSIDE the panel count: `search` keeps its own visible input
  // in the bar and the IIFT filter is set by the always-visible summary chips.
  const count = ({ college='', year='', cycle='', sectors=[], program='', owner='', links=false }) =>
    (college?1:0) + (year?1:0) + (cycle?1:0) + (sectors.length?1:0) + (program?1:0) + (owner?1:0) + (links?1:0)

  it('is zero with nothing applied', () => {
    expect(count({})).toBe(0)
  })

  it('counts a multi-select once, not per selection', () => {
    expect(count({ sectors: ['BFSI','FMCG','Technology'] })).toBe(1)
  })

  it('adds up across different filters', () => {
    expect(count({ college:'SPJIMR', year:'2022', sectors:['BFSI'] })).toBe(3)
  })

  it('counts every panel filter when all are set', () => {
    expect(count({ college:'A', year:'2', cycle:'F', sectors:['x'], program:'P', owner:'me', links:true })).toBe(7)
  })
})
