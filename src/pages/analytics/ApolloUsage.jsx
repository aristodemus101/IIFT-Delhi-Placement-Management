import React, { useMemo, useState } from 'react'
import { Table, Badge, Spinner, TabBar } from '../../components/UI'
import { useApolloEnrichLog, parseEnrichDetail, useApolloUsage, todayKeyIST } from '../../lib/useOutreach'
import { bucketUsage, bucketRows, formatBucket } from '../../lib/alumni'

// Per-user Apollo usage breakdown — email enrichments vs phone reveals requested,
// grouped by the person who ran each enrichment. Answers "who is using it, and
// who is spending on phones". Data comes from the /auditLog apollo_enrich trail;
// counts are what was spent (new email credits) and phone reveals requested
// (budget-charged intent — NOT guaranteed delivered, since phones resolve async).

const WINDOWS = [
  { key: 'today', label: 'Today',  days: 0 },
  { key: '7d',    label: '7 days', days: 7 },
  { key: '30d',   label: '30 days', days: 30 },
  { key: 'all',   label: 'All time', days: null },
]

function startMsForWindow(days) {
  if (days == null) return 0           // all time
  if (days === 0) {                    // today, in Asia/Kolkata
    const key = todayKeyIST()          // YYYY-MM-DD (IST)
    // Midnight IST = 18:30 UTC the previous day. Build from the IST date parts.
    const [y, m, d] = key.split('-').map(Number)
    return Date.UTC(y, m - 1, d) - 5.5 * 3600 * 1000
  }
  return Date.now() - days * 24 * 3600 * 1000
}

function timeAgo(ms) {
  if (!ms) return '—'
  const diff = Date.now() - ms
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}d ago`
  return new Date(ms).toISOString().slice(0, 10)
}

export default function ApolloUsage() {
  const { entries, loading } = useApolloEnrichLog()
  const usage = useApolloUsage()
  const [win, setWin] = useState('30d')
  // Summary answers "who spent what overall"; the timeline answers "when",
  // which is the question a per-person daily cap actually raises.
  const [grain, setGrain] = useState('summary')

  const startMs = useMemo(() => {
    const w = WINDOWS.find(w => w.key === win)
    return startMsForWindow(w ? w.days : null)
  }, [win])

  const { rows, totals } = useMemo(() => {
    const byUser = new Map()  // email -> { email, email#, phone#, lastMs }
    let tEmail = 0, tPhone = 0
    for (const e of entries) {
      const ms = e.at?.toMillis?.() || 0
      if (ms < startMs) continue
      const who = e.by?.email || e.by?.uid || '(unknown)'
      const { enriched, phoneRequested } = parseEnrichDetail(e.detail)
      if (!enriched && !phoneRequested) continue
      const cur = byUser.get(who) || { email: who, enriched: 0, phone: 0, lastMs: 0 }
      cur.enriched += enriched
      cur.phone += phoneRequested
      cur.lastMs = Math.max(cur.lastMs, ms)
      byUser.set(who, cur)
      tEmail += enriched
      tPhone += phoneRequested
    }
    const rows = [...byUser.values()].sort(
      (a, b) => (b.enriched + b.phone) - (a.enriched + a.phone) || b.lastMs - a.lastMs
    )
    return { rows, totals: { email: tEmail, phone: tPhone, users: rows.length } }
  }, [entries, startMs])

  // Per-period, per-person breakdown. Built from the same audit entries, so
  // the two views can never disagree about a total.
  const timeline = useMemo(() => {
    if (grain === 'summary') return []
    const inWindow = entries.filter((e) => (e.at?.toMillis?.() || 0) >= startMs)
    return bucketRows(bucketUsage(inWindow, grain, parseEnrichDetail))
  }, [entries, startMs, grain])

  if (loading) return <Spinner />

  const headers = [
    { label: 'User' },
    { label: 'Email enrichments' },
    { label: 'Phone reveals requested' },
    { label: 'Last used' },
  ]

  const tableRows = rows.map(r => ([
    <span style={{ fontWeight: 600 }}>{r.email}</span>,
    <span style={{ fontVariantNumeric: 'tabular-nums' }}>{r.enriched}</span>,
    r.phone > 0
      ? <Badge color="amber">{r.phone}</Badge>
      : <span style={{ color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>0</span>,
    <span style={{ color: 'var(--text-3)' }}>{timeAgo(r.lastMs)}</span>,
  ]))

  return (
    <div style={{ flex: 1, overflow: 'auto', padding: '16px 24px' }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <TabBar
          tabs={WINDOWS.map(w => ({ key: w.key, label: w.label }))}
          active={win}
          onChange={setWin}
        />
        <span style={{ display: 'flex', gap: 4, marginLeft: 14 }}>
          {[['summary', 'Summary'], ['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly']]
            .map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setGrain(k)}
                aria-pressed={grain === k}
                style={{
                  padding: '5px 11px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
                  fontWeight: grain === k ? 'var(--weight-semibold)' : 'var(--weight-medium)',
                  border: `1px solid ${grain === k ? 'var(--accent)' : 'var(--border)'}`,
                  borderRadius: 999, cursor: 'pointer', whiteSpace: 'nowrap',
                  background: grain === k ? 'var(--accent-bg)' : 'var(--surface)',
                  color: grain === k ? 'var(--accent-text)' : 'var(--text-2)',
                }}
              >
                {label}
              </button>
            ))}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge color="blue">{totals.users} user{totals.users === 1 ? '' : 's'}</Badge>
          <Badge color="gray">{totals.email} email enrichments</Badge>
          <Badge color="amber">{totals.phone} phone reveals requested</Badge>
        </div>
      </div>

      {grain === 'summary' ? (
        <Table
          headers={headers}
          rows={tableRows}
          emptyMessage="No Apollo enrichments in this period."
        />
      ) : (
        <TimelineView periods={timeline} grain={grain} />
      )}

      <div style={{ marginTop: 16, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <Badge color="gray">{usage?.emailCreditsLifetime || 0} email credits (lifetime)</Badge>
        <Badge color="gray">{usage?.phoneCreditsLifetime || 0} phone credits delivered (lifetime)</Badge>
      </div>

      <p style={{ marginTop: 14, fontSize: 12, color: 'var(--text-3)', maxWidth: 680, lineHeight: 1.5 }}>
        Email enrichments are credits actually spent (already-enriched contacts are skipped, never
        re-charged). Phone reveals requested is the number submitted for reveal — budget-charged intent,
        not guaranteed delivery (some numbers resolve later via Apollo's async webhook, some not at all).
        Lifetime phone credits delivered reflects phones Apollo actually returned.
      </p>
    </div>
  )
}

/**
 * Per-period, per-person usage.
 *
 * One block per day / week / month, newest first, each listing everyone who
 * spent in that period. A flat table of 52 days x 18 people would be 900+
 * rows; grouping by period keeps the thing a person actually asks — "what did
 * we spend this week, and who" — answerable at a glance.
 *
 * Phone reveals carry their own bar because they cost roughly 8x an email and
 * are the number with a daily cap, so they deserve more than a column.
 */
function TimelineView({ periods, grain }) {
  if (!periods.length) {
    return (
      <p style={{
        margin: 0, padding: '40px 14px', textAlign: 'center',
        fontSize: 'var(--text-sm)', color: 'var(--text-3)',
      }}>
        No Apollo enrichments in this period.
      </p>
    )
  }

  // Scale every bar against the busiest period, so periods are comparable to
  // each other rather than each filling its own row.
  const peak = Math.max(1, ...periods.map((p) => p.total.emails + p.total.phones))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {periods.map((p) => (
        <section
          key={p.key}
          style={{
            border: '1px solid var(--border)', borderRadius: 'var(--radius)',
            background: 'var(--surface)', overflow: 'hidden',
          }}
        >
          <header style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '9px 14px', background: 'var(--surface2)',
            borderBottom: '1px solid var(--border)',
          }}>
            <strong style={{ fontSize: 'var(--text-md)', color: 'var(--text)', minWidth: 110 }}>
              {formatBucket(p.key, grain)}
            </strong>
            <span style={{ flex: 1, display: 'flex', height: 6, borderRadius: 3, overflow: 'hidden', background: 'var(--surface)' }}>
              <span style={{ width: `${(p.total.emails / peak) * 100}%`, background: 'var(--accent)' }} />
              <span style={{ width: `${(p.total.phones / peak) * 100}%`, background: 'var(--amber)' }} />
            </span>
            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
              {p.total.emails.toLocaleString('en-IN')} email · {p.total.phones.toLocaleString('en-IN')} phone
              {' · '}{p.users.length} {p.users.length === 1 ? 'person' : 'people'}
            </span>
          </header>

          {p.users.map((u) => (
            <div
              key={u.email}
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0,1.6fr) 110px 150px 90px',
                alignItems: 'center', gap: 10,
                padding: '7px 14px', borderBottom: '1px solid var(--border)',
              }}
            >
              <span
                title={u.email}
                style={{
                  fontSize: 'var(--text-sm)', color: 'var(--text)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                }}
              >
                {u.email}
              </span>
              <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
                {u.emails.toLocaleString('en-IN')} email
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {u.phones > 0
                  ? <Badge color="amber">{u.phones} phone</Badge>
                  : <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>—</span>}
                {/* The per-person daily cap is 25; flag a day that hit it. */}
                {grain === 'day' && u.phones >= 25 ? (
                  <span title="Reached the 25/day personal phone cap"
                    style={{ fontSize: 'var(--text-xs)', color: 'var(--red-text)' }}>
                    at cap
                  </span>
                ) : null}
              </span>
              <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                {u.calls} {u.calls === 1 ? 'call' : 'calls'}
              </span>
            </div>
          ))}
        </section>
      ))}
    </div>
  )
}
