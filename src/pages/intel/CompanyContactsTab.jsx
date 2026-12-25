import React from 'react'
import { Badge } from '../../components/UI'
import { MatchHeader, MatchGroup, WeakGroups } from './CompanyAlumniTab'

/**
 * Outreach contacts the committee extracted at a matched company.
 * PURELY PRESENTATIONAL — props only, no Firestore imports.
 *
 * The card here is written from scratch rather than reusing ContactCard from
 * OutreachPage: that component is not exported and carries SPOC write
 * affordances (the star toggle calls setPrimarySpoc). This view is read-only,
 * so it shows isPrimarySpoc as a label instead.
 */

const ROW_CAP = 50

export default function CompanyContactsTab({ groups = [], count = 0 }) {
  const strong = groups.filter(g => g.tier === 'exact' || g.tier === 'high')
  const weak = groups.filter(g => g.tier === 'weak')

  if (count === 0) {
    return (
      <div style={{ textAlign: 'center', color: 'var(--text-3)', padding: '40px 0', fontSize: 13 }}>
        No extracted contacts for this company.
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <MatchHeader
        count={count}
        companies={groups.length}
        noun={count === 1 ? 'contact' : 'contacts'}
      />
      {strong.map(g => (
        <MatchGroup key={`${g.tier}-${g.name}`} group={g}>
          <ContactRows rows={g.contacts} />
        </MatchGroup>
      ))}
      <WeakGroups groups={weak} strongCount={strong.length} render={g => <ContactRows rows={g.contacts} />} />
    </div>
  )
}

function ContactRows({ rows = [] }) {
  const shown = rows.slice(0, ROW_CAP)
  const hidden = rows.length - shown.length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {shown.map((c, i) => (
        <div
          key={c.id || `${c.name}-${i}`}
          style={{
            border: '1px solid var(--border)', borderRadius: 8,
            padding: '8px 10px', background: 'var(--surface2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>
              {c.name || [c.firstName, c.lastName].filter(Boolean).join(' ') || '—'}
            </span>
            {c.isPrimarySpoc && <Badge color="amber">Primary contact</Badge>}
          </div>
          {(c.title || c.company) && (
            <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>
              {[c.title, c.company || c.organizationName].filter(Boolean).join(' · ')}
            </div>
          )}
          {c.email && (
            <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 3, wordBreak: 'break-all' }}>
              {c.email}
            </div>
          )}
          {c.phone && (
            <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 2 }}>
              {c.phone}
            </div>
          )}
        </div>
      ))}
      {hidden > 0 && (
        <div style={{ fontSize: 12, color: 'var(--text-3)', paddingLeft: 2, fontVariantNumeric: 'tabular-nums' }}>
          {hidden} more
        </div>
      )}
    </div>
  )
}
