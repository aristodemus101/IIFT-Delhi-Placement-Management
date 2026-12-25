import React from 'react'
import { PageHeader, Badge, Btn } from '../components/UI'
import { ExternalLink, Tag, Calendar, GraduationCap } from 'lucide-react'
import ReleaseHistory from './about/ReleaseHistory'

const VERSION     = import.meta.env.VITE_APP_VERSION   || 'dev'
const BUILD_DATE  = import.meta.env.VITE_APP_BUILD_DATE || null
const REPO        = 'aristodemus101/IIFT-Delhi-Placement-Management'
const RELEASE_URL = `https://github.com/${REPO}/releases/tag/${VERSION}`

export default function AboutPage() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader title="About" />

      {/* The scroller is full width; the COLUMN inside it is capped and
          centred. Capping the scroller itself (as this did) pinned everything
          to the left edge and left half a wide monitor empty. 880px keeps
          release prose near a readable measure while giving the release rows
          — version, title, badge and date on one line — room not to truncate. */}
      <div style={{ flex: 1, overflow: 'auto', padding: '28px 32px' }}>
        <div style={{ maxWidth: 880, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>

        {/* App identity */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '24px 28px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <GraduationCap size={28} color="var(--accent)" />
            <div>
              <div style={{ fontSize: 18, fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--text)' }}>PlacementOS</div>
              <div style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 500 }}>IIFT Delhi</div>
            </div>
          </div>
          <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.65, margin: 0 }}>
            Internal placement management platform for the IIFT Delhi Placement Committee.
            Designed to streamline candidate tracking, placement proposals, approvals,
            TPO outreach, and analytics across Summer Internship and Final Placement cycles.
          </p>
        </div>

        {/* Version info */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Release</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              <Tag size={13} color="var(--green-text)" />
              <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--text)' }}>{VERSION}</span>
              {/* "Latest" used to be hardcoded, so it asserted something this
                  page cannot actually know — the build has no way to ask
                  GitHub what the newest tag is. It now says what IS true:
                  this is the build you are running. */}
              {VERSION === 'dev'
                ? <Badge color="gray">Local build</Badge>
                : <Badge color="green">Running now</Badge>}
            </div>
            {BUILD_DATE && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--text-2)' }}>
                <Calendar size={13} />
                {BUILD_DATE}
              </div>
            )}
          </div>
          {VERSION !== 'dev' && (
            <a
              href={RELEASE_URL}
              target="_blank"
              rel="noopener noreferrer"
              style={{ textDecoration: 'none', width: 'fit-content' }}
            >
              <Btn variant="ghost" size="sm">
                <ExternalLink size={13} />
                View release on GitHub
              </Btn>
            </a>
          )}
        </div>

        {/* Release history. Below the current-version card, because "what am I
            running" is the more common question and should not require
            scrolling past ten releases to answer. */}
        <ReleaseHistory currentVersion={VERSION} />

        {/* Credits */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: '20px 28px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>Credits</div>
          <p style={{ fontSize: 13, color: 'var(--text-2)', lineHeight: 1.65, margin: 0 }}>
            Built and maintained by the <strong style={{ color: 'var(--text)' }}>IIFT Delhi Placement Committee</strong>.
          </p>
        </div>

        </div>
      </div>
    </div>
  )
}
