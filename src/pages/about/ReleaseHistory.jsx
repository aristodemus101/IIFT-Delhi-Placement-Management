import React, { useState } from 'react'
import { ChevronDown, ChevronRight, Tag, ExternalLink } from 'lucide-react'
import { Badge } from '../../components/UI'
import { RELEASES, RELEASE_KINDS, formatReleaseDate, findRelease } from '../../lib/releases'

const REPO = 'aristodemus101/IIFT-Delhi-Placement-Management'

/**
 * What changed, release by release.
 *
 * Collapsed by default and opened one at a time: ten releases with four or
 * five notes each is far too much to read at once, and the question people
 * actually arrive with is "what changed recently" — which the titles answer
 * without opening anything. The release matching the running build starts
 * open, because that is the one the reader is looking at.
 *
 * Each row is a real <button> with aria-expanded, so the list is reachable and
 * announced correctly with the keyboard; the panel it controls is linked by id.
 */
export default function ReleaseHistory({ currentVersion }) {
  // Which release bodies are open. Seeded with the running build so the page
  // opens showing what the reader is currently on.
  const [open, setOpen] = useState(() => new Set([currentVersion]))

  const toggle = (version) => setOpen((prev) => {
    const next = new Set(prev)
    if (next.has(version)) next.delete(version)
    else next.add(version)
    return next
  })

  const allOpen = RELEASES.every((r) => open.has(r.version))

  // The notes are hand-written, so they can lag the deployed build — which
  // showed as two different version numbers on one screen with no explanation
  // ("v1.2.7 Latest" above a list topping out at v1.2.0). Say so instead of
  // letting the reader reconcile it.
  const runningIsListed = currentVersion === 'dev' || !!findRelease(currentVersion)

  return (
    <section
      style={{
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)', overflow: 'hidden', flexShrink: 0,
      }}
      aria-labelledby="release-history-heading"
    >
      <header
        style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '20px 28px 14px',
        }}
      >
        <h2
          id="release-history-heading"
          style={{
            flex: 1, margin: 0,
            fontSize: 'var(--text-xs)', fontWeight: 'var(--weight-bold)',
            color: 'var(--text-3)', textTransform: 'uppercase',
            letterSpacing: '0.06em',
          }}
        >
          What&rsquo;s changed
        </h2>
        <button
          type="button"
          onClick={() => setOpen(allOpen ? new Set() : new Set(RELEASES.map((r) => r.version)))}
          style={{
            border: 'none', background: 'transparent', cursor: 'pointer',
            padding: 0, fontFamily: 'inherit', fontSize: 'var(--text-sm)',
            fontWeight: 'var(--weight-medium)', color: 'var(--accent-text)',
          }}
        >
          {allOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </header>

      {!runningIsListed ? (
        <p style={{
          margin: 0, padding: '0 28px 12px', fontSize: 'var(--text-sm)',
          color: 'var(--text-3)', lineHeight: 1.6,
        }}>
          You are running <strong style={{ color: 'var(--text-2)' }}>{currentVersion}</strong>.
          Notes below cover notable releases up to {RELEASES[0]?.version}; smaller
          fixes and deploys since then are not listed individually.
        </p>
      ) : null}

      <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>
        {RELEASES.map((r, i) => {
          const isOpen = open.has(r.version)
          const isCurrent = r.version === currentVersion
          const kind = RELEASE_KINDS[r.kind] || { label: r.kind, color: 'gray' }
          const panelId = `release-body-${r.version.replace(/\./g, '-')}`

          return (
            <li
              key={r.version}
              style={{ borderTop: i === 0 ? '1px solid var(--border)' : 'none' }}
            >
              <h3 style={{ margin: 0 }}>
                <button
                  type="button"
                  onClick={() => toggle(r.version)}
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  style={{
                    display: 'flex', alignItems: 'baseline', gap: 10,
                    width: '100%', padding: '13px 28px', textAlign: 'left',
                    border: 'none', borderBottom: '1px solid var(--border)',
                    background: isOpen ? 'var(--surface2)' : 'transparent',
                    cursor: 'pointer', fontFamily: 'inherit',
                  }}
                >
                  {isOpen
                    ? <ChevronDown size={14} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0, alignSelf: 'center' }} />
                    : <ChevronRight size={14} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0, alignSelf: 'center' }} />}

                  {/* Fixed width so every title starts at the same x — version
                      strings vary from "v1.1.9" to "v1.0.170". */}
                  <span
                    style={{
                      fontSize: 'var(--text-md)', fontWeight: 'var(--weight-bold)',
                      color: 'var(--text)', fontVariantNumeric: 'tabular-nums',
                      flexShrink: 0, width: 64,
                    }}
                  >
                    {r.version}
                  </span>

                  {/* The title carries the scanning load: someone should learn
                      what changed without opening a single row. */}
                  <span
                    style={{
                      flex: 1, minWidth: 0,
                      fontSize: 'var(--text-md)', fontWeight: 'var(--weight-medium)',
                      color: 'var(--text-2)',
                      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                    }}
                  >
                    {r.title}
                  </span>

                  {isCurrent ? <Badge color="green">Running now</Badge> : null}
                  {/* Fixed slot: without it the kind badge sits in a different
                      place on the one row that also carries "Running now". */}
                  <span className="release-row-kind" style={{ flexShrink: 0, width: 92, textAlign: 'right' }}>
                    <Badge color={kind.color}>{kind.label}</Badge>
                  </span>

                  {/* Right-aligned in a fixed column so the dates form a clean
                      edge instead of drifting with each title's length. */}
                  <span
                    className="release-row-date"
                    style={{
                      fontSize: 'var(--text-sm)', color: 'var(--text-3)',
                      whiteSpace: 'nowrap', flexShrink: 0,
                      fontVariantNumeric: 'tabular-nums',
                      width: 88, textAlign: 'right',
                    }}
                  >
                    {formatReleaseDate(r.date)}
                  </span>
                </button>
              </h3>

              {isOpen ? (
                <div
                  id={panelId}
                  style={{
                    padding: '14px 28px 18px 52px',
                    borderBottom: '1px solid var(--border)',
                    background: 'var(--surface2)',
                  }}
                >
                  <ul
                    style={{
                      listStyle: 'disc', margin: 0, paddingLeft: 18,
                      display: 'flex', flexDirection: 'column', gap: 9,
                    }}
                  >
                    {r.notes.map((note, n) => (
                      <li
                        key={n}
                        style={{
                          fontSize: 'var(--text-md)', color: 'var(--text-2)',
                          lineHeight: 1.65, textWrap: 'pretty',
                          // Long-form prose: keep lines readable rather than
                          // letting them run the full width of the card.
                          maxWidth: '62ch',
                        }}
                      >
                        {note}
                      </li>
                    ))}
                  </ul>

                  <div style={{
                    display: 'flex', alignItems: 'center', gap: 10,
                    flexWrap: 'wrap', marginTop: 12,
                  }}>
                    <a
                      href={`https://github.com/${REPO}/releases/tag/${r.version}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: 5,
                        fontSize: 'var(--text-sm)',
                        fontWeight: 'var(--weight-medium)',
                        color: 'var(--text-3)', textDecoration: 'none',
                      }}
                    >
                      <Tag size={11} aria-hidden="true" />
                      Technical detail for {r.version}
                      <ExternalLink size={11} aria-hidden="true" />
                    </a>
                    {/* The row hides its date below 700px; keep it reachable
                        here so a narrow screen does not lose it entirely. */}
                    <span
                      className="release-body-date"
                      style={{
                        display: 'none', fontSize: 'var(--text-sm)',
                        color: 'var(--text-3)', fontVariantNumeric: 'tabular-nums',
                      }}
                    >
                      Released {formatReleaseDate(r.date)}
                    </span>
                  </div>
                </div>
              ) : null}
            </li>
          )
        })}
      </ol>

      <p
        style={{
          margin: 0, padding: '12px 28px 16px',
          fontSize: 'var(--text-sm)', color: 'var(--text-3)', lineHeight: 1.6,
        }}
      >
        Notable releases only. Smaller fixes and deploy updates are not listed.
      </p>
    </section>
  )
}
