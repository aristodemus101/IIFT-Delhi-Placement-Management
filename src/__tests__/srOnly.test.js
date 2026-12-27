/**
 * `.sr-only` must not be able to extend the document.
 *
 * It was `position: absolute` with no positioned ancestor, so every hidden
 * label resolved against the initial containing block (the document) and
 * landed at its own absolute Y. On Intel that is one span per table row:
 * 50 rows pushed the document to 2518px inside a 651px viewport, and the
 * WHOLE page scrolled — sidebar and header included — instead of the table.
 *
 * Measured on production: document height 2518px -> 651px with `fixed`.
 * `fixed` anchors to the viewport, so a hidden label can never contribute to
 * document height regardless of where it is used or what its ancestors are.
 *
 * jsdom does no layout, so this asserts the CSS contract rather than geometry.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const css = fs.readFileSync(path.resolve(__dirname, '../index.css'), 'utf8')

function srOnlyBlock() {
  const m = css.match(/\.sr-only\s*\{([^}]*)\}/)
  return m ? m[1] : null
}

describe('.sr-only', () => {
  it('is defined', () => {
    expect(srOnlyBlock()).not.toBeNull()
  })

  it('uses position:fixed, never absolute', () => {
    const block = srOnlyBlock()
    expect(block).toMatch(/position:\s*fixed/)
    expect(block).not.toMatch(/position:\s*absolute/)
  })

  it('is pinned to the viewport origin so it cannot extend the page', () => {
    const block = srOnlyBlock()
    expect(block).toMatch(/top:\s*0/)
    expect(block).toMatch(/left:\s*0/)
  })

  it('stays a 1px box with no box-model contribution', () => {
    const block = srOnlyBlock()
    expect(block).toMatch(/width:\s*1px/)
    expect(block).toMatch(/height:\s*1px/)
    expect(block).toMatch(/margin:\s*0/)
    expect(block).toMatch(/padding:\s*0/)
    expect(block).toMatch(/overflow:\s*hidden/)
  })
})
