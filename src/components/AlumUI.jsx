import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { Search, X, Check, ChevronDown, Undo2 } from 'lucide-react'

/**
 * Primitives Alum Base needs that UI.jsx does not have yet. Styled entirely
 * from the existing design tokens so nothing here is a second design system.
 *
 * Kept in their own file rather than added to UI.jsx because they are large
 * and specific; if another page wants them later they can move up.
 */

// ── SearchBox ────────────────────────────────────────────────────────────────
/**
 * The always-visible list search. Ctrl/Cmd+K and "/" focus it, Escape clears
 * it, and a clear button appears once there is text.
 *
 * The input is UNCONTROLLED by the debounce: it updates instantly on every
 * keystroke while only the derived query is debounced, so typing never feels
 * laggy even though filtering waits for a pause.
 */
export function SearchBox({
  value, onChange, placeholder = 'Search…', resultCount = null, busy = false, autoFocusKey = true,
}) {
  const ref = useRef(null)

  useEffect(() => {
    if (!autoFocusKey) return
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      const typing = tag === 'input' || tag === 'textarea' || e.target?.isContentEditable
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault()
        ref.current?.focus()
        ref.current?.select()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [autoFocusKey])

  return (
    <div style={{ position: 'relative', flex: '1 1 280px', minWidth: 220 }}>
      <Search
        size={14}
        aria-hidden="true"
        style={{
          position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)',
          color: 'var(--text-3)', pointerEvents: 'none',
        }}
      />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && value) { e.preventDefault(); onChange('') } }}
        placeholder={placeholder}
        aria-label="Search alumni"
        style={{
          width: '100%', padding: '8px 30px 8px 30px',
          border: '1px solid var(--border)', borderRadius: 'var(--radius)',
          background: 'var(--surface)', color: 'var(--text)',
          fontSize: 'var(--text-md)', fontFamily: 'inherit',
          outline: 'none', transition: 'border-color .15s, box-shadow .15s',
        }}
        onFocus={(e) => {
          e.currentTarget.style.borderColor = 'var(--accent)'
          e.currentTarget.style.boxShadow = '0 0 0 3px var(--accent-bg)'
        }}
        onBlur={(e) => {
          e.currentTarget.style.borderColor = 'var(--border)'
          e.currentTarget.style.boxShadow = 'none'
        }}
      />
      {value ? (
        <button
          type="button"
          onClick={() => { onChange(''); ref.current?.focus() }}
          aria-label="Clear search"
          style={{
            position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            width: 20, height: 20, padding: 0, borderRadius: 4,
            border: 'none', background: 'var(--surface2)', color: 'var(--text-2)',
            cursor: 'pointer',
          }}
        >
          <X size={12} aria-hidden="true" />
        </button>
      ) : null}
      {/* Announce result counts to screen readers without a visual duplicate. */}
      <span aria-live="polite" className="sr-only">
        {busy ? 'Searching' : resultCount == null ? '' : `${resultCount} results`}
      </span>
    </div>
  )
}

// ── Combobox ─────────────────────────────────────────────────────────────────
/**
 * A select with its own search box, for facets too large for a <select>: the
 * company list alone has 4,334 distinct values, where a native dropdown is
 * both slow to render and unusable to scan.
 *
 * Only `limit` matches render at a time, with a count of what is hidden, so
 * the DOM stays small however large the facet grows.
 */
export function Combobox({
  value, onChange, options, placeholder = 'Any', label,
  limit = 200, width = 190, formatCount = true,
}) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [active, setActive] = useState(0)
  const boxRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  useEffect(() => { if (open) inputRef.current?.focus() }, [open])

  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase()
    const src = needle
      // Match on what the user can SEE. An option may carry a separate label
      // (uid as value, person's name as label) — searching the uid would
      // make the box feel broken.
      ? options.filter((o) => String(o.label ?? o.value).toLowerCase().includes(needle))
      : options
    return { shown: src.slice(0, limit), total: src.length }
  }, [options, q, limit])

  useEffect(() => { setActive(0) }, [q])

  const pick = useCallback((v) => {
    onChange(v)
    setOpen(false)
    setQ('')
  }, [onChange])

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, matches.shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)) }
    else if (e.key === 'Enter') {
      e.preventDefault()
      const o = matches.shown[active]
      if (o) pick(o.value)
    } else if (e.key === 'Escape') { e.preventDefault(); setOpen(false) }
  }

  const selected = options.find((o) => o.value === value)
  const selectedLabel = selected ? (selected.label ?? selected.value) : null

  return (
    <div ref={boxRef} style={{ position: 'relative', width }}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 6,
          padding: '7px 9px', fontSize: 'var(--text-md)', fontFamily: 'inherit',
          border: '1px solid var(--border)', borderRadius: 'var(--radius)',
          background: 'var(--surface)',
          color: value ? 'var(--text)' : 'var(--text-3)',
          cursor: 'pointer', textAlign: 'left',
        }}
      >
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {selected ? selectedLabel : placeholder}
        </span>
        <ChevronDown size={13} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0 }} />
      </button>

      {open ? (
        <div
          style={{
            position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 50,
            width: Math.max(width, 240),
            background: 'var(--surface)', border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius)', boxShadow: 'var(--shadow-lg, 0 8px 24px rgba(0,0,0,.12))',
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: 6, borderBottom: '1px solid var(--border)' }}>
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={onKeyDown}
              placeholder="Type to filter…"
              aria-label={`Filter ${label || 'options'}`}
              style={{
                width: '100%', padding: '6px 8px', fontSize: 'var(--text-sm)',
                fontFamily: 'inherit', border: '1px solid var(--border)',
                borderRadius: 4, background: 'var(--bg)', color: 'var(--text)', outline: 'none',
              }}
            />
          </div>
          <div role="listbox" style={{ maxHeight: 260, overflowY: 'auto' }}>
            <Option selected={!value} onClick={() => pick('')} label={placeholder} muted />
            {matches.shown.map((o, i) => (
              <Option
                key={o.value}
                selected={o.value === value}
                highlighted={i === active}
                onClick={() => pick(o.value)}
                onMouseEnter={() => setActive(i)}
                label={o.label ?? o.value}
                count={formatCount ? o.count : null}
              />
            ))}
            {matches.total === 0 ? (
              <div style={{ padding: '14px 10px', fontSize: 'var(--text-sm)', color: 'var(--text-3)', textAlign: 'center' }}>
                No match
              </div>
            ) : null}
            {matches.total > matches.shown.length ? (
              <div style={{
                padding: '7px 10px', fontSize: 'var(--text-xs)', color: 'var(--text-3)',
                borderTop: '1px solid var(--border)', background: 'var(--surface2)',
              }}>
                {matches.total - matches.shown.length} more — keep typing to narrow
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function Option({ selected, highlighted, onClick, onMouseEnter, label, count, muted }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      style={{
        width: '100%', display: 'flex', alignItems: 'center', gap: 8,
        padding: '7px 10px', border: 'none', cursor: 'pointer', textAlign: 'left',
        fontSize: 'var(--text-md)', fontFamily: 'inherit',
        background: highlighted ? 'var(--surface2)' : 'transparent',
        color: muted ? 'var(--text-3)' : 'var(--text)',
      }}
    >
      <span style={{ width: 13, flexShrink: 0, color: 'var(--accent)' }}>
        {selected ? <Check size={13} aria-hidden="true" /> : null}
      </span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {label}
      </span>
      {count != null ? (
        <span style={{
          flexShrink: 0, fontSize: 'var(--text-xs)', color: 'var(--text-3)',
          fontVariantNumeric: 'tabular-nums',
        }}>
          {count.toLocaleString('en-IN')}
        </span>
      ) : null}
    </button>
  )
}

// ── Chip ─────────────────────────────────────────────────────────────────────
/** A toggle filter. Pressed state is conveyed by aria-pressed, not colour alone. */
export function Chip({ active, onClick, children, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={!!active}
      title={title}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 5,
        padding: '5px 10px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
        fontWeight: active ? 'var(--weight-semibold)' : 'var(--weight-medium)',
        border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
        borderRadius: 999,
        background: active ? 'var(--accent-bg)' : 'var(--surface)',
        color: active ? 'var(--accent-text)' : 'var(--text-2)',
        cursor: 'pointer', whiteSpace: 'nowrap',
        transition: 'background .12s, border-color .12s, color .12s',
      }}
    >
      {active ? <Check size={11} aria-hidden="true" /> : null}
      {children}
    </button>
  )
}

// ── Skeleton ─────────────────────────────────────────────────────────────────
/**
 * Shown only for a genuine wait (the one-off directory fetch). A skeleton for
 * an operation that completes in 2 ms is a flicker, not feedback, so the list
 * never uses one for filtering.
 */
export function SkeletonRows({ rows = 12, cols = 6 }) {
  return (
    <div aria-hidden="true" style={{ padding: '0 2px' }}>
      <style>{`
        @keyframes alumShimmer { 0% { opacity: .55 } 50% { opacity: 1 } 100% { opacity: .55 } }
        @media (prefers-reduced-motion: reduce) {
          .alum-skeleton { animation: none !important }
        }
      `}</style>
      {Array.from({ length: rows }).map((_, r) => (
        <div
          key={r}
          style={{
            display: 'flex', alignItems: 'center', gap: 16,
            padding: '11px 14px', borderBottom: '1px solid var(--border)',
          }}
        >
          <div
            className="alum-skeleton"
            style={{
              width: 28, height: 28, borderRadius: 999, background: 'var(--surface2)',
              animation: 'alumShimmer 1.4s ease-in-out infinite',
              animationDelay: `${r * 60}ms`, flexShrink: 0,
            }}
          />
          {Array.from({ length: cols }).map((_, c) => (
            <div
              key={c}
              className="alum-skeleton"
              style={{
                height: 9, borderRadius: 4, background: 'var(--surface2)',
                flex: c === 0 ? '0 0 170px' : '1 1 0',
                animation: 'alumShimmer 1.4s ease-in-out infinite',
                animationDelay: `${r * 60 + c * 40}ms`,
              }}
            />
          ))}
        </div>
      ))}
    </div>
  )
}

// ── Toast ────────────────────────────────────────────────────────────────────
/**
 * Confirmation with an optional Undo. Every destructive or bulk action gets
 * one: an action a person can reverse in one click never needs a confirm
 * dialog, which is both faster and kinder than an "are you sure?".
 */
export function Toast({ toast, onUndo, onDismiss }) {
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(onDismiss, toast.duration ?? 6000)
    return () => clearTimeout(t)
  }, [toast, onDismiss])

  if (!toast) return null

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed', bottom: 20, left: '50%', transform: 'translateX(-50%)',
        zIndex: 300, display: 'flex', alignItems: 'center', gap: 12,
        padding: '10px 14px', maxWidth: 'min(92vw, 520px)',
        background: 'var(--text)', color: 'var(--bg)',
        border: '1px solid var(--border-strong)', borderRadius: 'var(--radius)',
        boxShadow: '0 10px 30px rgba(0,0,0,.22)',
        fontSize: 'var(--text-md)',
        animation: 'alumToastIn .18s ease-out',
      }}
    >
      <style>{`
        @keyframes alumToastIn {
          from { opacity: 0; transform: translate(-50%, 8px) }
          to   { opacity: 1; transform: translate(-50%, 0) }
        }
        @media (prefers-reduced-motion: reduce) {
          [role="status"] { animation: none !important }
        }
      `}</style>
      <span style={{ flex: 1 }}>{toast.message}</span>
      {onUndo && toast.undo ? (
        <button
          type="button"
          onClick={onUndo}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 5,
            padding: '4px 9px', border: '1px solid currentColor', borderRadius: 4,
            background: 'transparent', color: 'inherit', cursor: 'pointer',
            fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-semibold)',
            fontFamily: 'inherit', flexShrink: 0,
          }}
        >
          <Undo2 size={12} aria-hidden="true" /> Undo
        </button>
      ) : null}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        style={{
          display: 'flex', padding: 2, border: 'none', borderRadius: 4,
          background: 'transparent', color: 'inherit', cursor: 'pointer', opacity: .7,
          flexShrink: 0,
        }}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  )
}

/** Toast state with a built-in undo slot. */
export function useToast() {
  const [toast, setToast] = useState(null)
  const show = useCallback((message, undo = null, duration = 6000) => {
    setToast({ message, undo, duration, key: Date.now() })
  }, [])
  const dismiss = useCallback(() => setToast(null), [])
  const runUndo = useCallback(async () => {
    const fn = toast?.undo
    setToast(null)
    if (fn) await fn()
  }, [toast])
  return { toast, show, dismiss, runUndo }
}

// ── Pager ────────────────────────────────────────────────────────────────────
/**
 * Numbered pagination with first/last, gaps, a page-size select and a jump box.
 * Collapses to "‹ Prev · Page X of Y · Next ›" on narrow screens, where
 * numbered pages do not fit and are fiddly to tap.
 */
export function Pager({
  page, totalPages, totalRows, pageSize, pageList: pages,
  onPage, onPageSize, pageSizes = [25, 50, 100, 200], narrow = false,
  itemLabel = 'records', pageSizeLabel = 'Rows',
}) {
  const [jump, setJump] = useState('')
  const from = totalRows === 0 ? 0 : (page - 1) * pageSize + 1
  const to = Math.min(page * pageSize, totalRows)

  const btn = (enabled) => ({
    minWidth: 30, height: 28, padding: '0 8px',
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    border: '1px solid var(--border)', borderRadius: 'var(--radius)',
    background: 'var(--surface)', color: enabled ? 'var(--text-2)' : 'var(--text-3)',
    cursor: enabled ? 'pointer' : 'not-allowed', opacity: enabled ? 1 : .45,
    fontSize: 'var(--text-sm)', fontFamily: 'inherit',
  })

  if (narrow) {
    return (
      <nav aria-label="Pagination" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        gap: 10, padding: '10px 14px', borderTop: '1px solid var(--border)',
        background: 'var(--surface)',
      }}>
        <button type="button" style={btn(page > 1)} disabled={page <= 1} onClick={() => onPage(page - 1)}>
          ‹ Prev
        </button>
        <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
          Page {page} of {totalPages}
        </span>
        <button type="button" style={btn(page < totalPages)} disabled={page >= totalPages} onClick={() => onPage(page + 1)}>
          Next ›
        </button>
      </nav>
    )
  }

  return (
    <nav
      aria-label="Pagination"
      style={{
        display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        padding: '10px 14px', borderTop: '1px solid var(--border)',
        background: 'var(--surface)',
      }}
    >
      <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
        {totalRows === 0
          ? 'No records'
          : <>Showing <strong style={{ color: 'var(--text)' }}>{from.toLocaleString('en-IN')}–{to.toLocaleString('en-IN')}</strong> of {totalRows.toLocaleString('en-IN')} {itemLabel}</>}
      </span>

      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginLeft: 'auto' }}>
        <button type="button" style={btn(page > 1)} disabled={page <= 1} onClick={() => onPage(1)} aria-label="First page">«</button>
        <button type="button" style={btn(page > 1)} disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Previous page">‹</button>
        {pages.map((p, i) => p === '…' ? (
          <span key={`gap${i}`} style={{ padding: '0 3px', color: 'var(--text-3)', fontSize: 'var(--text-sm)' }}>…</span>
        ) : (
          <button
            key={p}
            type="button"
            onClick={() => onPage(p)}
            aria-label={`Page ${p}`}
            aria-current={p === page ? 'page' : undefined}
            style={{
              ...btn(true),
              fontVariantNumeric: 'tabular-nums',
              ...(p === page ? {
                background: 'var(--accent)', borderColor: 'var(--accent)',
                color: '#fff', fontWeight: 'var(--weight-semibold)',
              } : {}),
            }}
          >
            {p}
          </button>
        ))}
        <button type="button" style={btn(page < totalPages)} disabled={page >= totalPages} onClick={() => onPage(page + 1)} aria-label="Next page">›</button>
        <button type="button" style={btn(page < totalPages)} disabled={page >= totalPages} onClick={() => onPage(totalPages)} aria-label="Last page">»</button>
      </div>

      {totalPages > 7 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const n = Number(jump)
            if (Number.isInteger(n) && n >= 1 && n <= totalPages) onPage(n)
            setJump('')
          }}
          style={{ display: 'flex', alignItems: 'center', gap: 5 }}
        >
          <label htmlFor="alum-jump" style={{ fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>Go to</label>
          <input
            id="alum-jump"
            value={jump}
            onChange={(e) => setJump(e.target.value.replace(/\D/g, ''))}
            inputMode="numeric"
            style={{
              width: 54, padding: '5px 7px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
              border: '1px solid var(--border)', borderRadius: 'var(--radius)',
              background: 'var(--surface)', color: 'var(--text)', outline: 'none',
              fontVariantNumeric: 'tabular-nums',
            }}
          />
        </form>
      ) : null}

      <label style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
        {pageSizeLabel}
        <select
          value={pageSize}
          onChange={(e) => onPageSize(Number(e.target.value))}
          aria-label={`${pageSizeLabel} per page`}
          style={{
            padding: '5px 6px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
            border: '1px solid var(--border)', borderRadius: 'var(--radius)',
            background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
          }}
        >
          {pageSizes.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </nav>
  )
}
