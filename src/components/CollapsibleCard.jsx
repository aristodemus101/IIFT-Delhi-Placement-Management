import React, { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Badge } from './UI'

/**
 * A settings block that is closed until someone wants it.
 *
 * Page/action access and field visibility are consulted occasionally and
 * change rarely, but each renders a long table — left open they pushed the
 * everyday committee list off the screen. A plain <details> would do the
 * collapsing, but it cannot show a summary of what is inside, which is the
 * part that makes a closed section safe: a row count and whether anything
 * has been overridden, so nothing hides silently.
 */
export default function CollapsibleCard({
  icon: Icon, title, subtitle, summary, changedCount = 0,
  badgeLabel = 'changed', badgeColor = 'amber',
  defaultOpen = false, children,
}) {
  const [open, setOpen] = useState(defaultOpen)

  return (
    <section style={{
      border: '1px solid var(--border)', borderRadius: 'var(--radius)',
      background: 'var(--surface)', overflow: 'hidden',
    }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{
          display: 'flex', alignItems: 'center', gap: 10, width: '100%',
          padding: '12px 14px', cursor: 'pointer', textAlign: 'left',
          border: 'none', background: open ? 'var(--surface2)' : 'transparent',
          borderBottom: open ? '1px solid var(--border)' : 'none',
          fontFamily: 'inherit',
        }}
      >
        {open
          ? <ChevronDown size={14} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0 }} />
          : <ChevronRight size={14} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0 }} />}
        {Icon ? <Icon size={15} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0 }} /> : null}
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{
            display: 'block', fontSize: 'var(--text-lg)',
            fontWeight: 'var(--weight-semibold)', color: 'var(--text)',
          }}>
            {title}
          </span>
          {/* --text-2, not --text-3. Closed, this line is the only thing
              standing in for the body, so it is load-bearing: it carries the
              count and any overrides. --text-3 (#9ca3af) on --surface2
              (#f4f6fb) is ~2.3:1, below the WCAG AA 4.5:1 floor for body text.
              Reserve --text-3 for genuinely secondary copy. */}
          <span style={{ display: 'block', fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
            {open ? subtitle : (summary || subtitle)}
          </span>
        </span>
        {!open && changedCount > 0 ? (
          <Badge color={badgeColor}>{changedCount} {badgeLabel}</Badge>
        ) : null}
      </button>

      {open ? <div style={{ padding: '14px' }}>{children}</div> : null}
    </section>
  )
}
