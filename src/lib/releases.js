// Release history shown on the About page.
//
// HAND-WRITTEN AND DELIBERATELY SO. The pipeline's auto-generated GitHub
// release notes are raw commit subjects ("fix(hosting): the bare / was still
// served max-age=3600") — accurate, but written for whoever wrote the commit.
// The people reading this panel are committee members, so each entry says what
// changed for THEM.
//
// Only notable releases are listed. There are 100+ tags, most of them
// same-day deploy increments; listing every one would bury the real changes.
// A release with no user-visible change does not belong here.
//
// ── Adding an entry ─────────────────────────────────────────────────────────
// Newest FIRST. On a release worth recording:
//   { version, date (ISO), title, kind, notes: [...] }
// `kind` drives the badge: 'feature' | 'fix' | 'security' | 'performance'.
// Write notes in plain language, present tense, no commit prefixes and no
// internal identifiers. Say the effect, not the mechanism.
//
// The panel renders whatever is here, so an entry appears in the app only
// after the next deploy. That is the accepted trade for notes that read well
// and load instantly (the repo is private, so the GitHub API returns 404 for
// an ordinary signed-in browser).

export const RELEASES = [
  {
    version: 'v1.2.8',
    date: '2026-12-25',
    title: 'Security, reliability and a faster Intel page',
    kind: 'security',
    notes: [
      'Every known security advisory in the app\u2019s dependencies is now cleared \u2014 fourteen of them, seven rated high. This included the spreadsheet library that reads your import files and the router that handles every page you open.',
      'The app now has automatic daily backups of all placement data, kept for seven weeks. There were none before.',
      'If a page ever fails to load, you now get an explanation and a reload button instead of a blank white screen \u2014 and your data is never at risk when that happens. Mistyped links show a proper \u201cpage not found\u201d rather than an empty page.',
      'The Intel page loads much faster and its company list no longer mislabels how many companies each sector has. Clicking a sector heading now filters to it.',
      'Outreach reclaimed about a third of the space above the contact list, and the phone-reveal budget moved into the header where it is visible from any tab.',
      'Companies where a primary SPOC is marked now stand out on the Intel list, with a filter to show only those.',
    ],
  },
  {
    version: 'v1.2.0',
    date: '2026-12-25',
    title: 'See everyone you know at a company',
    kind: 'feature',
    notes: [
      'Open any company on the Intel page and two new tabs show the outreach contacts the committee has extracted there, and the alumni who work there — so "do we know anyone at this company" is one search instead of three.',
      'Company names are matched across Intel, Outreach and Alum Base even when they are written differently. Matches are labelled as exact or likely, weaker guesses are kept separate, and every row shows the name it matched on so a wrong match is easy to spot.',
      'Alumni appear by name, role and batch only. Phone numbers and email addresses stay restricted to the roles that already hold alum contact access, exactly as on Alum Base.',
      'Searching a company with no intel record now tells you what we do have, rather than showing an empty result — which is the case where the question matters most.',
      'The Intel page loads much faster: it listed every company at once, and now pages through them 50 at a time. The IIFT benchmark counts still reflect the whole list, not just the page on screen.',
      'Fixed a matching fault that credited companies with IIFT history they did not have — "EY" was matching "Bulls Eye Nashik Center". Some benchmark counts will shift in both directions as a result, and are now correct.',
    ],
  },
  {
    version: 'v1.1.11',
    date: '2026-12-25',
    title: 'Everyone gets the current version',
    kind: 'fix',
    notes: [
      'Opening the site after a while no longer serves an old copy of the page. Returning users were getting the version from their last visit, which is why the app seemed to need several refreshes before it worked.',
      'Adding someone to the team now shows them in the list straight away. Previously a new member stayed invisible until the first time they signed in.',
    ],
  },
  {
    version: 'v1.1.9',
    date: '2026-12-25',
    title: 'Apollo usage by day, week and month',
    kind: 'feature',
    notes: [
      'Analytics → Apollo Usage can now be viewed by day, week or month, per person, so you can see how credits are being spent over time rather than as one running total.',
      'Email and phone spend are counted separately, because phone reveals are the expensive ones.',
    ],
  },
  {
    version: 'v1.1.1',
    date: '2026-12-20',
    title: 'Alum Base, credit caps and the Team Access rebuild',
    kind: 'feature',
    notes: [
      'Alum Base: a searchable directory of 22,427 alumni, with cohorts that can be assigned to committee members year-wise or batch-wise, plus call logging and shared notes.',
      'Alumni phone numbers and emails are visible only to roles granted contact access. TPO and Faculty Incharge can see who an alum is, never how to reach them, and the source spreadsheet cannot be downloaded by anyone through the app.',
      'Apollo phone reveals are now capped at 25 per person per day alongside the 500 account-wide daily limit, so one person can no longer use up the shared pool.',
      'Outreach contacts can be marked as Primary SPOC or Important, with filters and a dedicated tab for each.',
      'Team Access was rebuilt around committees: each PC is a card you expand to change a member\u2019s access, with Convener, Treasurer and Assistant to the Convener as offices held by a committee member.',
      'Page and action access, and field visibility, are now collapsible sections instead of permanently open tables.',
    ],
  },
  {
    version: 'v1.1.0',
    date: '2026-12-20',
    title: 'Security hardening',
    kind: 'security',
    notes: [
      'Closed a flaw that let any Google account create its own administrator record. Team roles are now issued only by the server, never by the browser.',
      'Suspending someone now takes effect immediately instead of lasting until their session happened to expire.',
      'A replace-import can no longer leave a cohort empty if it fails partway: records are written before the old ones are removed.',
      'Apollo spending is reserved in a single atomic step, so two people enriching at once cannot both slip past the daily budget.',
    ],
  },
  {
    version: 'v1.0.170',
    date: '2026-12-20',
    title: 'Faster page switching',
    kind: 'performance',
    notes: [
      'Switching tabs no longer re-downloads the roster every time. Around 23,000 records were being fetched again on each switch; data is now shared across pages and kept between visits.',
      'Searching and sorting large lists is roughly 28\u00d7 faster on each keystroke.',
    ],
  },
  {
    version: 'v1.0.140',
    date: '2026-11-12',
    title: 'Roster performance',
    kind: 'performance',
    notes: [
      'The roster now renders only the rows on screen, so large cohorts scroll smoothly.',
      'Data is cached on the device, so the app opens with content already in place instead of blank.',
    ],
  },
  {
    version: 'v1.0.120',
    date: '2026-10-31',
    title: 'Quick Profile and Outreach pagination',
    kind: 'feature',
    notes: [
      'Quick Profile on the Roster looks up any candidate across all cohorts and produces a clean IIFT-branded profile card you can download as an image or copy as text.',
      'Outreach contact cards are paginated, so a long list no longer slows the page down.',
    ],
  },
  {
    version: 'v1.0.100',
    date: '2026-10-14',
    title: 'Outreach — contact enrichment',
    kind: 'feature',
    notes: [
      'New Outreach tab: search for people by title and company, or paste LinkedIn profiles, and get back work emails and mobile numbers.',
      'Searching costs nothing and shows masked results; details are fetched only for the people you pick, and anyone already enriched is never paid for twice.',
    ],
  },
  {
    version: 'v1.0.80',
    date: '2026-09-15',
    title: 'Placement trends and profile PDFs',
    kind: 'feature',
    notes: [
      'Analytics gained a Placement Trends view: timeline, heatmap, running tally and projections.',
      'Select candidates on the Roster and print them as formatted profile pages.',
    ],
  },
  {
    version: 'v1.0.60',
    date: '2026-08-20',
    title: 'Remapper wizard',
    kind: 'feature',
    notes: [
      'Importing a spreadsheet with unfamiliar column names is now a guided four-step process that suggests the mapping for you and confirms before anything is written.',
    ],
  },
]

/** Badge colour and label per release kind. Keep in step with UI.jsx colours. */
export const RELEASE_KINDS = {
  feature:     { label: 'Feature',     color: 'blue'  },
  fix:         { label: 'Fix',         color: 'amber' },
  security:    { label: 'Security',    color: 'red'   },
  performance: { label: 'Performance', color: 'green' },
}

/** Day-month-year, e.g. "25 Dec 2026". Stable regardless of the viewer's locale. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function formatReleaseDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''))
  if (!m) return ''
  const [, y, mo, d] = m
  const month = MONTHS[Number(mo) - 1]
  if (!month) return ''
  return `${Number(d)} ${month} ${y}`
}

/**
 * The entry matching the running build, if it is listed.
 *
 * VITE_APP_VERSION is the deployed tag; on a local build it is 'dev' and
 * matches nothing, which is correct — a dev build is not a release.
 */
export function findRelease(version) {
  return RELEASES.find((r) => r.version === version) || null
}
