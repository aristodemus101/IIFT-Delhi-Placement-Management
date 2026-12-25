import React, { useState, useId } from 'react'
import { Badge } from '../../components/UI'
import { ChevronRight, ChevronDown, ExternalLink } from 'lucide-react'
import { tierLabel } from '../../lib/companyMatch'

/**
 * Alumni at a matched company. PURELY PRESENTATIONAL — props only.
 *
 * SECURITY: this file must never import useAlumContact, reference the
 * /alumni/{id}/contact/{doc} subcollection, or render an alum's phone or
 * email. Those live behind the alum.contacts scope, which TPO and
 * faculty_incharge do NOT hold, and this tab renders on the Intel page which
 * both roles can open. Rows are names only. Reachability is shown from the
 * booleans already on the alum doc (hasPhone / hasEmail, alumni.js:269-271) as
 * plain text labels — never a value, never a tappable affordance.
 */

const ROW_CAP = 50

export default function CompanyAlumniTab({ groups = [], count = 0 }) {
  const strong = groups.filter(g => g.tier === 'exact' || g.tier === 'high')
  const weak = groups.filter(g => g.tier === 'weak')

  if (count === 0) {
    return (
      <div style={{ textAlign: 'center', color: 'var(--text-3)', padding: '40px 0', fontSize: 13 }}>
        No alumni on record at this company.
      </div>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <MatchHeader
        count={count}
        companies={groups.length}
        noun={count === 1 ? 'alum' : 'alumni'}
      />
      {strong.map(g => (
        <MatchGroup key={`${g.tier}-${g.name}`} group={g}>
          <AlumniRows rows={g.alumni} />
        </MatchGroup>
      ))}
      <WeakGroups groups={weak} strongCount={strong.length} render={g => <AlumniRows rows={g.alumni} />} />
    </div>
  )
}

function AlumniRows({ rows = [] }) {
  const shown = rows.slice(0, ROW_CAP)
  const hidden = rows.length - shown.length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {shown.map((a, i) => (
        <div
          key={a.id || `${a.name}-${i}`}
          style={{
            border: '1px solid var(--border)', borderRadius: 8,
            padding: '8px 10px', background: 'var(--surface2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text)' }}>
              {a.name || '—'}
            </span>
            {/* Do-not-contact is the one flag that changes whether you act, so
                it leads rather than sitting with the metadata. */}
            {a.doNotContact ? <Badge color="red">Do not contact</Badge> : null}
            {a.unverified ? <Badge color="amber">Unverified</Badge> : null}
          </div>

          <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>
            {a.role || 'Role not on record'}
            {/* batch is null on ~12% of records; only render when present, or
                the row shows a stray separator. */}
            {a.batch ? <>{' · '}<span style={{ fontVariantNumeric: 'tabular-nums' }}>{a.batch}</span></> : null}
            {a.location ? <>{' · '}{a.location}</> : null}
          </div>

          {a.domain ? (
            <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 2 }}>{a.domain}</div>
          ) : null}

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
            {/* LinkedIn is a public profile URL and sits on the alum doc, which
                every recognised role may read — it is NOT part of the
                alum.contacts-gated subcollection. Safe to surface, and it is
                how most people will actually make contact. */}
            {a.linkedin ? (
              <a
                href={a.linkedin}
                target="_blank"
                rel="noopener noreferrer"
                onClick={e => e.stopPropagation()}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 3,
                  fontSize: 11, fontWeight: 500, color: 'var(--accent-text)',
                  textDecoration: 'none',
                }}
              >
                LinkedIn <ExternalLink size={10} aria-hidden="true" />
              </a>
            ) : null}

            {/* Reachability only — never the value itself. */}
            {(a.hasPhone || a.hasEmail) ? (
              <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
                {[a.hasPhone && 'Phone on file', a.hasEmail && 'Email on file']
                  .filter(Boolean).join(' · ')}
              </span>
            ) : null}

            {/* Someone has already called: say so, so two people do not both
                reach out cold. */}
            {a.callCount > 0 ? (
              <span style={{ fontSize: 11, color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums' }}>
                {a.callCount} call{a.callCount === 1 ? '' : 's'} logged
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

// ── Shared match-presentation pieces ─────────────────────────────────────────
// Kept in this file and imported by CompanyContactsTab: two consumers do not
// justify a third module, and both tabs must stay visually identical.

export function MatchHeader({ count, companies, noun }) {
  return (
    <div>
      <div style={{ fontSize: 13, color: 'var(--text-2)', fontVariantNumeric: 'tabular-nums' }}>
        {count} {noun} at {companies} matching compan{companies === 1 ? 'y' : 'ies'}
      </div>
      {/* Always visible, never a tooltip, never dismissible: the match is a
          guess and the user must be able to see that while reading the rows. */}
      <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4, lineHeight: 1.5 }}>
        Matched by company name, not a verified company ID. Names come from
        different reports and may refer to different entities.
      </div>
    </div>
  )
}

export function MatchGroup({ group, children }) {
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)' }}>{group.name}</span>
        {/* Colour is decoration; tierLabel carries the meaning in words. */}
        <Badge color={group.tier === 'exact' ? 'green' : 'blue'}>{tierLabel(group.tier)}</Badge>
      </div>
      {children}
    </div>
  )
}

export function WeakGroups({ groups = [], strongCount = 0, render }) {
  // Open by default when the weak bucket is effectively the whole answer.
  //
  // A single-token query like "Deloitte" demotes every sub-brand (Deloitte USI,
  // Monitor Deloitte, Deloitte Consulting) to 'weak', because one token
  // genuinely is a weaker signal — "Apollo" matching Apollo Tyres AND Apollo
  // Hospitals is the case the demotion exists for. But collapsing 17 of 18
  // results behind a disclosure hides the answer rather than qualifying it.
  // When there is little or nothing above the fold, show the matches and let
  // the per-row "Possible match" badge carry the uncertainty.
  const [open, setOpen] = useState(() => strongCount === 0 && groups.length > 0)
  const regionId = useId()

  if (groups.length === 0) return null

  const Chevron = open ? ChevronDown : ChevronRight

  return (
    <div>
      <button
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        aria-controls={regionId}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 5,
          border: 'none', background: 'none', cursor: 'pointer', padding: '4px 0',
          fontSize: 12, fontWeight: 600, color: 'var(--text-2)',
          fontFamily: 'var(--font-sans)',
        }}
      >
        <Chevron size={13} aria-hidden="true" />
        {groups.length} more possible match{groups.length === 1 ? '' : 'es'}
      </button>
      {open && (
        <div
          id={regionId}
          role="region"
          aria-label="Possible matches"
          style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 10 }}
        >
          {groups.map(g => (
            <MatchGroup key={`weak-${g.name}`} group={g}>{render(g)}</MatchGroup>
          ))}
        </div>
      )}
    </div>
  )
}
