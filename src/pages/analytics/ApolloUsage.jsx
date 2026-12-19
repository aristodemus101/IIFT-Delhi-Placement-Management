import React, { useMemo, useState } from 'react'
import { Table, Badge, Spinner, TabBar } from '../../components/UI'
import { useApolloEnrichLog, parseEnrichDetail, useApolloUsage, todayKeyIST } from '../../lib/useOutreach'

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
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Badge color="blue">{totals.users} user{totals.users === 1 ? '' : 's'}</Badge>
          <Badge color="gray">{totals.email} email enrichments</Badge>
          <Badge color="amber">{totals.phone} phone reveals requested</Badge>
        </div>
      </div>

      <Table
        headers={headers}
        rows={tableRows}
        emptyMessage="No Apollo enrichments in this period."
      />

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
