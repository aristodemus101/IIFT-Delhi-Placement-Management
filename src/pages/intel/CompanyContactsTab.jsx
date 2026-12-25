import React from 'react'
import { Badge } from '../../components/UI'
import { ExternalLink } from 'lucide-react'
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
          {c.location ? (
            <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{c.location}</div>
          ) : null}

          {/* Email and phone are selectable and actionable — these are the
              reason the committee spent credits. mailto/tel so a click does the
              obvious thing rather than forcing a copy-paste. */}
          {c.email ? (
            <div style={{ marginTop: 4 }}>
              <a
                href={`mailto:${c.email}`}
                onClick={e => e.stopPropagation()}
                style={{ fontSize: 12, color: 'var(--accent-text)', textDecoration: 'none', wordBreak: 'break-all' }}
              >
                {c.email}
              </a>
            </div>
          ) : null}
          {c.phone ? (
            <div style={{ marginTop: 2 }}>
              <a
                href={`tel:${String(c.phone).replace(/\s+/g, '')}`}
                onClick={e => e.stopPropagation()}
                style={{ fontSize: 12, color: 'var(--accent-text)', textDecoration: 'none', fontVariantNumeric: 'tabular-nums' }}
              >
                {c.phone}
              </a>
            </div>
          ) : null}
          {/* A phone reveal was requested and has not landed yet — say so, or
              the card looks like it simply has no number. */}
          {!c.phone && c.phoneStatus === 'requested' ? (
            <div style={{ fontSize: 11, color: 'var(--amber-text)', marginTop: 2 }}>
              Phone requested — arrives shortly
            </div>
          ) : null}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            {c.linkedinUrl ? (
              <a
                href={c.linkedinUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 500, color: 'var(--accent-text)', textDecoration: 'none' }}
              >
                LinkedIn <ExternalLink size={10} aria-hidden="true" />
              </a>
            ) : null}
            {/* Who spent the credit. Useful for asking them what happened on
                the call before spending another one. */}
            {(c.enrichedBy?.email || c.enrichedBy) ? (
              <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
                Extracted by {String(c.enrichedBy?.email || c.enrichedBy).split('@')[0]}
              </span>
            ) : null}
          </div>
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
