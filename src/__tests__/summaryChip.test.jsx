// @vitest-environment jsdom
/**
 * Intel summary chips — box geometry.
 *
 * These chips shipped twice with broken padding because the defect was
 * reasoned about from the source instead of measured on a rendered element.
 *
 * The actual cause: the style object mixed the `padding` shorthand with a
 * conditional `paddingLeft`. React serialises an `undefined` longhand as an
 * EMPTY declaration (`padding-left:;`) which still overrides the shorthand
 * and resets that side to 0. So the plain chips rendered padding-left:0 with
 * padding-right:12px — icon jammed against the border, value floating away
 * from it — while the edge chips got 15px. Three different left paddings
 * across four chips in one row.
 *
 * jsdom resolves inline styles, so these assertions catch that class of bug
 * without a browser. Keep them measuring COMPUTED values, never the source.
 */
import React from 'react'
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { Building2, CheckCircle } from 'lucide-react'
import { SummaryChip } from '../pages/IntelPage'

afterEach(cleanup)

const chipOf = (container) => container.firstChild

describe('SummaryChip box geometry', () => {
  it('gives a plain chip equal left and right padding', () => {
    const { container } = render(
      <SummaryChip icon={Building2} color="gray" label="Companies" value="1,117" />
    )
    const s = chipOf(container).style
    expect(s.paddingLeft).toBe('12px')
    expect(s.paddingRight).toBe('12px')
    expect(s.paddingTop).toBe('6px')
    expect(s.paddingBottom).toBe('6px')
  })

  it('never renders an empty padding declaration', () => {
    // The exact failure: `padding-left:;` silently resetting the side to 0.
    const { container } = render(
      <SummaryChip icon={Building2} color="gray" label="Companies" value="1,117" />
    )
    const inline = chipOf(container).getAttribute('style')
    expect(inline).not.toMatch(/padding[a-z-]*:\s*;/)
    expect(chipOf(container).style.paddingLeft).not.toBe('')
  })

  it('offsets an edge chip by exactly the width of its stripe', () => {
    // The 3px inset stripe paints over the padding, so the edge chip adds it
    // back: 12 + 3 = 15. That keeps its icon optically level with the others.
    const { container } = render(
      <SummaryChip icon={CheckCircle} color="green" label="Companies at IIFT" value="188" edge />
    )
    const s = chipOf(container).style
    expect(s.paddingLeft).toBe('15px')
    expect(s.paddingRight).toBe('12px')
    expect(s.boxShadow).toContain('inset 3px')
  })

  it('keeps every chip in a row on the same vertical box', () => {
    // Mixed edge/plain is the real arrangement in the summary bar.
    const { container } = render(
      <div>
        <SummaryChip icon={Building2} color="gray" label="Companies" value="1,117" />
        <SummaryChip icon={CheckCircle} color="green" label="At IIFT" value="188" edge />
        <SummaryChip icon={Building2} color="blue" label="Records" value="3,260" />
      </div>
    )
    const chips = [...container.firstChild.children]
    expect(chips).toHaveLength(3)

    const tops = new Set(chips.map(c => c.style.paddingTop))
    const bottoms = new Set(chips.map(c => c.style.paddingBottom))
    const rights = new Set(chips.map(c => c.style.paddingRight))
    expect(tops).toEqual(new Set(['6px']))
    expect(bottoms).toEqual(new Set(['6px']))
    expect(rights).toEqual(new Set(['12px']))

    // The ONLY permitted left-padding variation is the stripe offset.
    const lefts = chips.map(c => c.style.paddingLeft)
    expect(new Set(lefts)).toEqual(new Set(['12px', '15px']))
    expect(lefts.filter(l => l === '15px')).toHaveLength(1)
  })

  it('does not let the icon shrink when the bar scrolls', () => {
    const { container } = render(
      <SummaryChip icon={Building2} color="gray" label="Companies" value="1,117" />
    )
    const icon = chipOf(container).querySelector('svg')
    expect(icon.style.flexShrink).toBe('0')
  })
})
