# PlacementOS — CLAUDE.md

Project-level instructions for Claude Code. These override defaults.

---

## Project Overview

**PlacementOS** is the placement management platform for IIFT Delhi (and other campuses). It is a React + Firebase SPA used by the placement committee, TPOs, and faculty to manage student placements, outreach activities, and analytics.

- **Stack:** React 18, React Router v6, Vite, Firebase (Auth, Firestore, Storage, Functions), PapaParse, XLSX, Lucide icons
- **Auth:** Google Sign-In only. Allowlist-gated via `/config/authorizedUsers` in Firestore.
- **Hosting:** Two environments — `localhost` / staging host → **staging** Firebase project; production domain → **production** Firebase project (auto-detected in `src/lib/firebase.js`)
- **Gemini:** Column auto-mapping in the Remapper, plus Activity parsing. Calls go through the `callGemini` Cloud Function; the key is in **Secret Manager** as `GEMINI_API_KEY`. **Never a `VITE_` variable** — Vite inlines those into the public bundle, which is how the key was drained on 2026-12-15.

---

## Running the App

```bash
npm run dev       # start dev server (connects to STAGING Firebase)
npm run build     # production build
npm run preview   # preview production build locally
```

Dev server runs on `localhost` → always hits **staging** Firebase. Never test destructive operations against production.

### Node / npm toolchain (read before touching dependencies)

**CI runs Node 22** (all three workflows). This is a hard floor, not a preference:
`firebase-tools` v16+ refuses to run on Node 20 (`Firebase CLI v16.x is
incompatible with Node.js v20.x`), so the deploy step fails even when build
passes. Cloud Functions also run `nodejs22`.

**Generate `package-lock.json` with npm 10.8.2 (Node 20's npm), not npm 11.**
This is not historical advice — it bit again on 2026-12-25 during the
dependency upgrade, failing two production deploys. Use nvm:
`export PATH="$HOME/.nvm/versions/node/v20.20.2/bin:$PATH"` then `npm install`.
Verify afterwards that ALL 49 `@esbuild/*` entries carry `"optional": true`,
including the nested `vitest/node_modules/@esbuild/*` ones — checking only the
top-level entries gives a false pass.
npm 11 drops `"optional": true` from 26 of the 49 `@esbuild/*` platform
packages, so `npm ci` then fails on the Linux runner with:

```
npm error code EBADPLATFORM
npm error notsup Unsupported platform for @esbuild/netbsd-arm64
```

The lockfile is `lockfileVersion: 3` and installs fine under Node 22's npm
10.9.9 — only *generation* is version-sensitive. After regenerating, verify
with the command CI actually runs:

```bash
npm ci && npm run build && npx vitest run
```

(Node 22 + npm 11 cannot build the tree at all — arborist throws
`Cannot read properties of null (reading 'edgesOut')` on vitest's optional
`@napi-rs/canvas` peer.)

---

## Deploy Flow

### The full release cycle (how everything actually ships)

There are **two independent deploy tracks**. This split is the single most important thing to understand:

| What | How it deploys | Trigger |
|------|----------------|---------|
| **Frontend (Hosting)** — the website, all `src/` code | **GitHub Actions pipeline** (automatic) | push to `main` |
| **Cloud Functions + Firestore rules** | **Manual** `firebase deploy` | run by a human |

**A push to `main` deploys ONLY the frontend.** Functions (`functions/index.js`) and `firestore.rules` are NOT in the pipeline — if you change either, you must deploy them by hand (see below). Forgetting this is why a new Cloud-Function-backed feature can appear in the UI but error at runtime.

#### Track 1 — Frontend (automatic, via `.github/workflows/deploy-production.yml`)
On every push to `main`, the pipeline:
1. `npm ci`, then computes the next version tag by bumping the PATCH of the highest existing semver tag (e.g. `v1.1.9` → `v1.1.10`). It no longer hardcodes `v1.0.` and counts tags — that could never reach `v1.1`, and a hand-made minor tag inflated the count.
2. `npm run build` — with `VITE_APP_VERSION` and `VITE_APP_BUILD_DATE` injected. **No API key is injected at build time, ever.** Every `VITE_` value ships to the browser in cleartext, so a secret there is a published secret.
3. Deploys `dist/` to production Hosting (`iiftd-pc.web.app`, project `placement-management-6133f`, channel `live`) using the **`FIREBASE_SERVICE_ACCOUNT_PLACEMENT_MANAGEMENT_6133F`** GitHub secret (the service account `firebase init hosting:github` generated for the production project).
4. Generates a changelog from commits since the last tag and creates the GitHub Release.

Check status: `gh run list --limit 5`. Production is live only when the run shows **`✓ completed success`** — a green build with a failed deploy step still shows as a failed run, and the site does NOT update.

Staging: push to the `staging` branch → staging project. PRs → temporary preview channel (7-day expiry).

#### Track 2 — Functions + rules (manual)
After changing `functions/` or `firestore.rules`:
```bash
firebase use production
firebase deploy --only functions,firestore:rules --project production
# or a single function:  firebase deploy --only functions:enrichContacts --project production
firebase use staging   # switch back so `npm run dev` hits staging again
```
Apollo secrets are set once with `firebase functions:secrets:set APOLLO_API_KEY` / `APOLLO_WEBHOOK_TOKEN` (stored in Secret Manager only).

### Normal workflow
1. Make changes, `npm run build` locally to verify, run `npx vitest run`.
2. Commit with the co-author line, push to `main` (only with user confirmation).
3. Watch `gh run list --limit 5` until the production run is **`✓ completed success`**.
4. If you touched functions/rules, run the manual Track-2 deploy.

### Manual Hosting deploy (fallback when the pipeline is down)
If the GitHub Actions deploy fails (e.g. the service account lost permissions), ship the frontend directly from an authenticated machine — this uses the user's own credentials, not the CI service account:
```bash
npm run build
firebase use production
firebase deploy --only hosting --project production
firebase use staging
```
This does NOT create a tag/release (the pipeline does that), so prefer fixing the pipeline. Never deploy to production without user confirmation.

### Fixing a broken pipeline deploy (service-account auth)
Symptom: the pipeline's **Build** step passes but the **Deploy** step fails with `PERMISSION_DENIED` / `AUTH_PERMISSION_DENIED` on `firebasehosting.googleapis.com`. The service account behind the deploy secret lost access or its key expired. Fix:
- **Regenerate (what was done on 2026-10-31):** `firebase use production` FIRST (so it targets the right project — running it against staging makes a staging secret, the original mistake), then `firebase init hosting:github` — answer the repo as `aristodemus101/IIFT-Delhi-Placement-Management`, build script `npm ci && npm run build`, and **No** to the "auto-deploy on merge" prompt. It creates a fresh service account and uploads its JSON as a secret named after the project: **`FIREBASE_SERVICE_ACCOUNT_PLACEMENT_MANAGEMENT_6133F`**. `deploy-production.yml` now references that exact name, so they're in sync. `firebase init` also rewrites `firebase.json`/`.firebaserc` (cosmetic reformat — revert with `git checkout`) and drops a redundant `firebase-hosting-pull-request.yml` (delete it — `preview.yml` already handles PR previews).
- **Or grant roles in GCP IAM** (project `placement-management-6133f`): give the deploy service account **Firebase Hosting Admin** + **Service Usage Consumer**.
- **Or grant roles in GCP IAM** (project `placement-management-6133f`) to the existing deploy service account: **Firebase Hosting Admin** + **Service Usage Consumer**.

---

## Release Process

### When to create a release
After every significant milestone — not every commit. Triggers:
- Major new features (new page, new data model, new workflow)
- Performance improvements with measurable impact
- Security fixes
- Bug fixes affecting data integrity or user access
- Batch of related improvements shipped together

Minor copy changes, icon tweaks, and single-line fixes do not warrant a release on their own.

### How releases work (automated)
Every push to `main` triggers the GitHub Actions pipeline which **automatically creates a versioned GitHub Release** (next patch above the highest tag) after a successful deploy. You do not need to create releases manually — they are created by the pipeline.

To verify a release was created:
```bash
gh release list --limit 5
gh release view v1.1.9
```

### Release notes (manual, for significant changes)
The auto-created release has a bare commit message. For major milestones, add descriptive notes:

```bash
gh release edit v1.1.9 --notes "$(cat <<'EOF'
## Summary
- What changed and why (not just what)
- Breaking changes (if any)
- Migration steps (if any)

## Test coverage
- N tests passing (vitest)
- Auth/security invariants: verified
- Layout: verified

## Deploy
- Deployed to production: iiftd-pc.web.app
- Staging verified before production: yes
EOF
)"
```

### Release notes shown in the app

The About page has a **What's changed** panel listing notable releases. It reads
`src/lib/releases.js`, which is **hand-written** — the pipeline's auto-generated
GitHub notes are raw commit subjects, written for whoever wrote the commit, not
for the committee members reading this panel.

After a release worth recording, prepend an entry:

```js
{
  version: 'v1.1.12',
  date: '2026-12-26',           // ISO; newest entry first
  kind: 'feature',              // feature | fix | security | performance
  title: 'Short scannable summary',
  notes: ['Plain-language sentence saying what changed for the user.'],
}
```

Rules the tests enforce (`src/__tests__/releases.test.js`): newest first, no
duplicate versions, a known `kind`, notes that are full sentences ending in a
full stop, and **no commit prefixes or file names** in the text.

Not every release belongs here — there are 100+ tags, mostly same-day deploy
bumps. Skip anything with no user-visible change. An entry appears in the app
only after the next deploy.

### Versioning convention
The pipeline auto-increments the PATCH of the highest tag. **Current series: `v1.1.N`** (latest `v1.1.9`). Semantic versioning intent:
- `v1.1.N` — production-stable, incremental improvements
- `v1.1.0` — major new module or breaking schema change (manual tag required)
- `v2.0.0` — architectural rewrite (manual tag required)

To manually tag a major version:
```bash
git tag v1.1.0 -m "Release v1.1.0: <short description>"
git push origin v1.1.0
gh release create v1.1.0 --title "v1.1.0" --notes "..."
```

### Rollback
Each GitHub Release is tied to a specific commit SHA. To roll back production:
1. Find the last good release: `gh release list`
2. Get its commit: `gh release view v1.1.N --json targetCommitish`
3. Revert: `git revert HEAD` (preferred) or coordinate a force-push with the team
4. Push the revert — the pipeline will deploy it as a new release

---

## Backups

Production Firestore has a **managed daily backup schedule**, 49-day
retention, created 2026-12-25. It is server-side: no Cloud Function, no cron,
nothing in this repo that can silently stop running.

```bash
npx firebase firestore:backups:schedules:list --project production
npx firebase firestore:backups:list --project production
```

**Restore procedure, what is NOT covered, and the per-term restore drill are
in [`docs/BACKUP_RESTORE.md`](docs/BACKUP_RESTORE.md).** Read it before you
need it: a restore creates a NEW database and never overwrites the live one,
which is what makes the drill safe to run.

Not in the backup: Cloud Storage (the sealed alumni workbook), Secret Manager,
and **Firebase Auth users** — losing those uids would orphan every
`roles/{uid}` doc.

---

## Firebase Projects

| Environment | Project ID | Used when |
|-------------|-----------|-----------|
| Staging | `placement-mgmt-staging` | localhost / staging host |
| Production | `placement-management-6133f` | production domain |

Firebase config lives in `src/lib/firebase.js`. Environment is exported as `ENVIRONMENT`.

Cloud Functions are deployed in region `asia-south1` (in `functions/index.js`):
- `pushFilteredToSheet` (onCall) — pushes filtered roster to the Playground Google Sheet.
- `enrichContacts` (onCall) — Apollo LinkedIn → contact enrichment; spends credits; admin|committee + config-gated.
- `searchPeople` (onCall) — Apollo People Search (by title + company); no credits; returns masked results.
- `apolloPhoneWebhook` (onRequest, public) — receives Apollo's async phone callback; guarded by a secret token.

**Functions + Firestore rules do NOT deploy via the GitHub Actions pipeline** (which only deploys Hosting). Deploy them manually: `firebase deploy --only functions,firestore:rules --project production`. The Apollo secrets (`APOLLO_API_KEY`, `APOLLO_WEBHOOK_TOKEN`) are set via `firebase functions:secrets:set` and live only in Secret Manager — never in the client, Firestore, or git. Pure cap/dedup logic is in `functions/apolloLimits.js` (unit-tested from `src/__tests__/apolloLimits.test.js`).

---

## Roles & Permissions

### Role keys (stored in Firestore `/roles/{uid}`)

| Key | Display name | Home route |
|-----|-------------|-----------|
| `admin` | Admin | `/` (Dashboard) |
| `convener` | Convener | `/` (Dashboard) |
| `treasurer` | Treasurer | `/` (Dashboard) |
| `assistant_convener` | Assistant to the Convener | `/` (Dashboard) |
| `committee` | Committee Member | `/` (Dashboard) |
| `tpo` | TPO | `/tpo` |
| `faculty_coordinator` | Faculty Incharge | `/analytics` |

The three PC offices (`convener`, `treasurer`, `assistant_convener`) hold
**identical** permissions: every committee permission, plus approving
placement changes, writing student records, managing intel and viewing the
roster. They are separate roles for accountability and audit attribution, not
as a power gradient. They do **not** get student deletion or financial figures
— those stay `admin`-only. A PC role also carries a `groupId` (`PC2628`).

### Roles vs. titles — two spellings of the same office

An office can be expressed two ways, and **both are live**:

| Spelling | Example | Status |
|---|---|---|
| **Role** | `{ role: 'convener' }` | Legacy. 34 live role docs still use it; `firestore.rules` reads it. |
| **Role + title** | `{ role: 'committee', title: 'convener' }` | Current model. Everyone in the PC is a Committee Member; three of them also hold an office. |

`effectiveRole({ role, title })` in `src/lib/iam.js` maps a title onto the
officer role the scope engine already understands, so the two behave
**identically** and can coexist. `displayRole()` is what the UI shows.

Migrating the 34 legacy docs off the officer roles is a separate, riskier
change — do not attempt it as a side effect of unrelated work. Until then,
any code that branches on an office must go through `effectiveRole`, never a
bare `role === 'convener'` comparison.

**CRITICAL:** The internal role key `faculty_coordinator` is stored in Firebase and must NEVER be renamed. Only the display label changes. The display label is `'Faculty Incharge'` (changed from "Faculty Coordinator" — do not revert).

### Master Admin
Defined in `src/lib/roleConfig.js` → `MASTER_ADMIN_EMAILS`. Master admins bypass the allowlist and can toggle master-admin status on other admins. There can be multiple master admins.

### Permission system

Authorization is **scope-based** — see **`docs/IAM.md`**, the normative
reference. A role maps to a set of scopes (`students.write`,
`placements.approve`, `financials.read`, …) and every check asks whether the
caller holds the scope a thing needs.

- `src/lib/iam.js` — the role → scope matrix, PC groups and tenure helpers.
  Pure data, no Firebase. **The matrix lives in three places that tests keep
  in sync**: here, `firestore.rules`, and `functions/iam.js`.
- `src/lib/iamMap.js` — translates the legacy page/action/field keys to scopes.
- `src/lib/permissions.js` — still the source for `PAGE_ACCESS`,
  `ACTION_ACCESS`, `FIELD_DEFAULTS`, `PAGE_LABELS`, `CONFIGURABLE_ROLES` and
  the Team Access grid. `ROLES` / `ROLE_LABELS` now come from `iam.js`.
- `src/lib/usePermissions.js` — React hook. `canAccessPage` / `canDo` /
  `fieldVisible` / `canSeeFinancials` keep their original signatures and
  resolve through scopes; the three `/config/*` override docs still apply on
  top, so the Team Access grid is unchanged.
- `src/lib/usePcGroups.js` — PC cohorts; every write goes through a callable.
- **`src/__tests__/iamParity.test.js` is the safety net**: it asserts the scope
  engine agrees with the legacy tables for every pre-existing role across every
  action, page and field. If you change the matrix and an existing role's
  access moves, that test fails. Make the change on a new role, or assert it
  deliberately in `iam.test.js`.

### PC committees
`pcGroups/{groupId}` (`PC2628` = 2026-2028). **Distinct from `batches/`** — a
PC group says who *administers*, a batch says which students are administered.
Groups are organisational + tenure only: being in `PC2628` does not restrict
which data you see.

- All writes go through `functions/iam.js` (`createPcGroup`,
  `deactivatePcGroup`, `upsertMember`, `deactivateMember`).
  `firestore.rules` denies client writes to `pcGroups` outright, so the
  lockout guards and audit entries cannot be skipped.
- Membership writes through `config/authorizedUsers` ({ emails[], roleMap{} }),
  the allowlist `AuthContext` already reads on first login — so someone can be
  added before they have ever signed in.
- **The last active master admin cannot be removed**, by any path.
- **Tenure is NOT enforced.** `tenureEnd` is stored and the UI flags a lapsed
  cohort, but ending one is a manual action. See docs/IAM.md §5 R3.

### Testing the rules
`npm run test:rules` runs the Firestore rules + IAM callable tests against the
emulator (needs a JDK: `brew install openjdk`, then
`export JAVA_HOME=$(brew --prefix openjdk)`). `tests/rules/current.test.js` is
a **characterization** suite — it pins what the rules did before the IAM
rebuild, so a change that moves an existing role's access fails loudly. Run it
before touching `firestore.rules`.
- `src/lib/AuthContext.jsx` — provides `user`, `role`, `isMasterAdmin`, `authStatus` via context
- **Master admin can only restrict field visibility further, never grant more than `admin`**
- Page access is enforced both client-side (`PageGate` in `App.jsx`) and in Firestore security rules

### Firestore security rules
`firestore.rules` — function names like `isFacultyCoordinator()` use the internal key `faculty_coordinator`. Comments in rules use "faculty_incharge" (updated). Do not rename the Firestore function names or role string values.

---

## Firestore Collections

| Collection | Purpose |
|-----------|---------|
| `/students/{id}` | Student records (per cohort) |
| `/pendingChanges/{id}` | Proposed changes (place/unplace/delete/import) awaiting approval |
| `/roles/{uid}` | Per-user role document |
| `/auditLog/{id}` | Immutable audit trail (append-only) |
| `/batches/{batchId}` | Cohort definitions |
| `/config/authorizedUsers` | Email allowlist + roleMap for first login |
| `/config/permissions` | Runtime-configurable permission overrides |
| `/templates/{id}` | Column-mapping templates (Remapper) |
| `/userPrefs/{uid}` | Per-user UI preferences (column visibility, sort, filters) |
| `/opportunities/{oppId}` | Placement opportunities (Activity page) |
| `/tpoProfiles/{tpoUid}` | TPO profile docs |
| `/tpoProfiles/{tpoUid}/outreach/{id}` | TPO outreach entries |
| `/intel/{docId}` | Recruiter intelligence records (multi-college, multi-year) |
| `/outreachContacts/{id}` | Apollo-enriched LinkedIn contacts (Outreach tab) |
| `/apolloCallLog/{id}` | Append-only ledger for the Apollo hourly rate limit (function-write-only) |
| `/config/apolloUsage` | Apollo credit/budget counters, incl. `phoneByUserDay.<IST-day>.<uid>` — **function-write-only, denied to all clients** |
| `/students/{id}/pay/{payId}` | Salary / CTC detail. **admin-only read AND write** — a subcollection because Firestore rules gate documents, not fields |
| `/pcGroups/{groupId}` | PC cohorts (`PC2628`). **Client writes denied outright** — all mutations go through `functions/iam.js` callables |
| `/alumni/{alumniId}` | Alumni directory — 22,427 records. Name / batch / company / role only; **no phone or email** |
| `/alumni/{id}/contact/{docId}` | Phone + email. Gated by `alum.contacts`; TPO and Faculty are denied the subcollection outright |
| `/alumni/{id}/calls/{callId}` | Call log entries (`alum.calls`) |
| `/alumni/{id}/comments/{commentId}` | Team notes (`alum.comment`) |
| `/alumCohorts/{cohortId}` | Alum cohort definitions (year-wise / batch-wise groupings) |
| `/alumCohortAssignments/{cohortId}` | Which PC member owns which alum cohort |
| `/alumPcs/{pcId}` | PC members available for alum assignment |

---

## Cohort / Batch System

- Cohort ID format: `'27-Delhi-IB'` (yearCode-Campus-Programme)
- Campuses: `Delhi`, `Kakinada`, `Gift City`, `Kolkata`
- Programmes: `IB`, `BA` (BA only at Delhi)
- Helpers in `src/lib/batch.js`
- `BatchContext` provides active cohorts and selected cohort state across the app

---

## Key Source Files

```
src/
  App.jsx                   # Router, AuthGate, PageGate, RoleHome
  lib/
    AuthContext.jsx          # Auth state, role loading, allowlist check
    permissions.js           # PAGE_ACCESS, ACTION_ACCESS, ROLE_LABELS, etc.
    usePermissions.js        # Runtime permission hook
    useRoles.js              # Firestore roles CRUD
    firebase.js              # Firebase init, env detection
    roleConfig.js            # MASTER_ADMIN_EMAILS
    batch.js                 # Cohort helpers
    columns.js               # OUR_COLS — canonical field definitions
    gemini.js                # Gemini 2.5 Flash calls (column mapping)
    sheetsSync.js            # Google Sheets sync helper
    useStudents.js           # Student data hook
    useOpportunities.js      # Opportunities/pipeline hook
    useTpoOutreach.js        # TPO outreach hooks (own + all)
    useSearch.js             # Full-text search across student columns
    intel.js                 # Intel: column mapping, dedup key, batch upload, fuzzy match
    useIntel.js              # Intel: Firestore hook, filter, IIFT benchmark join
    iam.js                   # Role → scope matrix, titles, PC groups (pure data)
    iamMap.js                # Legacy page/action/field keys → scopes
    usePcGroups.js           # PC cohorts; every write goes through a callable
    alumni.js                # Alum Base pure helpers: ids, search text, filter/sort/page,
                             #   cohort model, URL state, IST usage bucketing
    useAlumni.js             # Alum Base data hooks + module-level cache
    firestoreCache.js        # useLiveCollection / useCachedCollection + freshnessLabel
    useOutreach.js           # Outreach contacts hook (SPOC / Important marks)
    outreachStats.js         # Outreach aggregate helpers
    studentProfile.js        # Quick Profile field extraction (pure)
    profileCardCanvas.js     # IIFT-branded profile PNG, hand-drawn on canvas
    placementTrends.js       # Timeline / heatmap / projection maths
  config/
    activityTaxonomy.js      # Activity/opportunity type taxonomy
    opportunityActions.js    # Opportunity stage actions
  components/
    Layout.jsx               # App shell, sidebar nav, role chip
    UI.jsx                   # Design system: Btn, Input, Select, Badge, Modal, Table, etc.
    CohortPicker.jsx         # Cohort selector component
    AlumUI.jsx               # SearchBox (/ and ⌘K), Combobox, Chip, SkeletonRows, Toast, Pager
  pages/
    DashboardPage.jsx        # Summary stats (admin/committee)
    RosterPage.jsx           # Student roster with filters, sort, import
    PlacedPage.jsx           # Placed students view
    ActivityPage.jsx         # Opportunities / pipeline
    AnalyticsPage.jsx        # Analytics tabs; faculty_coordinator sees TPO tab only
    TpoPage.jsx              # TPO outreach (write for TPO; read-only for admin/faculty_incharge)
    ApprovalsPage.jsx        # Pending changes approval queue
    AdminPage.jsx            # Team access (roles), permissions grid, cohort management
    RemapperPage.jsx         # CSV column remapper (uses Gemini)
    IntelPage.jsx            # Recruiter intelligence (all roles)
    OutreachPage.jsx         # Apollo LinkedIn → contact enrichment (admin/committee, grantable)
    AlumBasePage.jsx         # Alum Base — 22,427-record alumni directory
    AboutPage.jsx            # About / info page
    LoginPage.jsx            # Google sign-in
    roster/
      ImportModal.jsx
      ColumnsModal.jsx
      PlaceModal.jsx
      ProfilePdfModal.jsx    # Selected-candidates → printable profile PDF
      QuickProfileModal.jsx  # Global candidate lookup → downloadable image / copy
      useRosterPrefs.js
    analytics/
      TpoAnalytics.jsx
      PlacementTrends.jsx    # Timeline / heatmap / tally / projections
      ApolloUsage.jsx        # Per-user Apollo spend (email vs phone) + day/week/month grain
    alum/
      AlumProfilePanel.jsx   # Right-side alum detail: contacts, calls, notes
      AlumAssignmentTab.jsx  # Assign alum cohorts to PC members (incl. PcPicker)
    admin/
      TeamAccessSection.jsx  # Committee cards, Standing roles, Invited; Add/New-group modals
      PageAccessSection.jsx  # Page + action access grid
      FieldVisibilitySection.jsx
      CollapsibleCard.jsx    # Shared collapsing wrapper for the admin sections
    intel/
      IntelTable.jsx         # Dense sortable table view
      CompanyDrawer.jsx      # Right-side detail panel (Overview/IIFT History/All Records/POC)
      IntelEditModal.jsx     # Add / edit single intel record
      UploadModal.jsx        # Excel bulk upload with parse preview + progress bar
```

---

## UI Component Conventions

All shared UI primitives are in `src/components/UI.jsx`:
- `Btn` — button with `variant` (`primary`/`ghost`/`danger`) and `size` (`sm`/`md`)
- `Input` — text/number input; always set explicit `width` via `style` prop
- `Select` — styled `<select>`; **has `width: 100%` by default** — always pass `style={{ width: 'auto' }}` when used inside a flex-wrap filter bar, or it will stretch full-width on wrap
- `Badge` — coloured label with `color` prop (`blue`/`amber`/`green`/`gray`/`red`)
- `Modal` — portal modal with `open`, `onClose`, `title`, `width`
- `Table` — plain table with `headers`, `rows`, `onRowContextMenu`. **Not virtualised** — it renders one `<tr>` per row, so the caller must page or cap the list before passing it in (Alum Base pages at 50, Outreach at 30)
- `PageHeader` — page title + subtitle

---

## Known Invariants / Never Break

1. **Never rename `faculty_coordinator`** in Firestore, rules, or role arrays. Only the display label (`ROLE_LABELS`) changes.
2. **No admin can approve their own pending change** — enforced in Firestore rules and UI.
3. **Master admin status** is separate from the `admin` role — a user can be `admin` without being master admin.
4. **`localhost` always hits staging** — firebase.js detects by hostname.
5. **`FIELD_DEFAULTS`** are hardcoded minimums — Firestore config can only restrict further, never grant more than admin.
6. **Firestore rules are the authoritative security layer** — UI permission checks are UX only.
7. **SIP columns must never be stored on the student doc** — `parseSipColumns()` strips them; they live only in `_placement_summer`.
8. **`config/authorizedUsers` must always exist** — master admins bypass it in code but all other users are blocked without it. Never delete this doc.
9. **Intel records are never hard-deleted from the client** — soft-delete sets `_deleted: true`; only admin can hard-delete via Firestore console. The `useIntel` hook always queries `where('_deleted', '!=', true)`.
10. **Intel dedup key** = `recruiterId + collegeName + placementYear + placementCycle + program` (all uppercased/normalised). Same company at different colleges = different docs. Do not change this key formula without migrating existing `_dedupKey` fields.
11. **Intel IIFT benchmark window** = last 2 calendar years. Hardcoded in `useIntel.js` as `currentYear - 2` — the code had drifted to `- 3` and was brought back into line (both windows yield the identical 181-company list on live data, so no counts moved). Never extend to all-time without user confirmation — it would collapse the "IIFT Gap" signal.
12. **The alumni workbook in Storage stays sealed** — `alum-base/**` is `allow read, write: if false` for every role including master admin. Never add a signed-URL callable, an admin download path, or a client read.
13. **Alum phone/email never enter `searchText`** — `buildSearchText()` omits them so the search index cannot confirm a contact the caller may not read.
14. **Alum contacts stay in the `contact` subcollection** — never denormalise phone/email onto the alum doc. Rules gate documents, not fields; moving them up grants them to everyone who can read the directory.
15. **Per-alum assignment counts must include `manualPcIds`** — counting cohort rules alone ignores 5,969 manually-assigned alumni and shows every PC at zero.
16. **Derived alum fields are written by Cloud Functions, never the client** — `commentCount`, `callStatus` and `callCount` are maintained by `onAlumCommentWritten` / `onAlumCallWritten`. `firestore.rules` permits an alum-doc update only for admin|officer (`canWriteAlumni`) or a do-not-contact toggle (`onlyDncFieldsChanged`), so a client write of these fields is **denied for plain `committee` members** — the subcollection entry saves and the parent update fails silently. That was a live bug in `logAlumCall`. Do not "fix" a future case by adding fields to `onlyDncFieldsChanged`: that lets any PC member write an arbitrary number into a field the UI presents as a fact.
17. **`staticFieldsChanged` must iterate `REBUILD_FIELDS`, not `SHARD_FIELDS`** — `REBUILD_FIELDS` is `SHARD_FIELDS` minus `LIVE_FIELDS`. The live fields are sharded (so the overlay stays bounded by edit rate) but are re-read by the client overlay, so a stale shard copy of one is corrected on read. Iterating all of `SHARD_FIELDS` means **one logged call marks the directory dirty and the next tick re-reads all 22,427 documents** — the exact cost sharding removed, on the most common committee action. Pinned by `src/__tests__/alumCounters.test.js`.
18. **Apollo caps are per-user AND account-wide** — 25 phone reveals/person/day, 500/day total, reserved in a single transaction with the per-user check first. Never relax one without the other.
19. **The shell must be `no-cache` at `/`, `/index.html` AND `**/!(*.*)`** — a rule for `/index.html` alone does **not** cover the URL people actually load. The SPA rewrite serves `index.html` at `/` and at every client-side route, and none of those paths match `/index.html`; production was returning `max-age=3600` on `/` while `/index.html` was correctly `no-cache`. Firebase applies the **last** matching rule, so keep `/assets/**` first or the extensionless glob would strip `immutable` from hashed assets.
20. **`sw.js` must be served `no-cache, no-store, must-revalidate`** — in `firebase.json`. A cached service worker serves stale assets for its whole max-age. This was the *first* half of the "takes ages to load, needs multiple refreshes" bug.
21. **`navigateFallback` must stay `null`** — in `vite.config.js`. It registers a `NavigationRoute` that serves the **precached** `index.html` cache-first, so the SW answers navigations before the network and the `no-cache` header on `/index.html` never applies. That was the *second* half of the stale-page bug. Workbox matches routes in registration order and emits the NavigationRoute first, so it shadows the NetworkFirst route entirely. **Omitting the key is not enough — vite-plugin-pwa injects it by default.** Pinned by `src/__tests__/swStrategy.test.js`.
22. **Never switch `registerType` to `'autoUpdate'`** — it forces `skipWaiting`, activating a new SW under an already-rendered page. Every page here is lazy-loaded (`App.jsx`), so the old page can then request chunk hashes the new deploy no longer has: a white screen mid-session. Updates wait; `PwaUpdatePrompt.jsx` decides when to apply them.
23. **Client writes to `pcGroups` and `roles` are denied outright** — role docs are created only by the `bootstrapOwnRole` callable, never self-minted. This closed a privilege-escalation hole where any Google account could write itself `{role:'admin', isMasterAdmin:true}`.
24. **Officer checks go through `effectiveRole()`** — never a bare `role === 'convener'`, or the `{role:'committee', title:'convener'}` spelling silently loses its permissions.

---

## Authorised Users

**Do not trust a hardcoded list here — read the live doc.** Membership changes
through the Team Access UI without anyone editing this file, so a table in
version control goes stale silently. The authority is
`config/authorizedUsers` ({ `emails[]`, `roleMap{}` }) plus the `/roles/{uid}`
docs.

```bash
# requires a service-account key:
GOOGLE_APPLICATION_CREDENTIALS=/path/to/key.json node -e "
  const a=require('firebase-admin');
  a.initializeApp({credential:a.credential.applicationDefault(),projectId:'placement-management-6133f'});
  a.firestore().doc('config/authorizedUsers').get().then(d=>console.log(JSON.stringify(d.data(),null,2)));
"
```

**`roleMap` keys escape dots** — `jatin_d27@iift_edu`, not `jatin_d27@iift.edu`.
A migration that writes real dots creates entries the allowlist never reads
(this happened once and left 35 dead entries). Always normalise both spellings
when looking a key up.

The snapshot below was accurate at the last manual sync and is kept only as a
rough shape of the team. Verify before relying on any row:

| Email | Role |
|---|---|
| divyaanshmehta513@gmail.com | admin (master) |
| divyaansh_d27@iift.edu | admin (master) |
| jay_d27@iift.edu | admin |
| adityasingh_d27@iift.edu | admin |
| basil_d27@iift.edu | admin |
| lakshyc_d27@iift.edu | committee |
| ranishka_d27@iift.edu | committee |
| rahulm_d27@iift.edu | committee |
| arnav_d27@iift.edu | committee |
| shibanee_ba27@iift.edu | committee |
| sidhant_d27@iift.edu | committee |
| jatin_d27@iift.edu | committee |
| mohamed_d27@iift.edu | committee |
| khushi_d27@iift.edu | committee |
| dev_ba27@iift.edu | committee |
| vaibhav_ba27@iift.edu | committee |
| preeti.tak@iift.edu | faculty_coordinator |
| preetitak@iift.edu | faculty_coordinator |
| sonali@iift.edu | tpo |
| monikatiwari@iift.edu | tpo |

---

# Engineering Operating System

This project prioritizes:

1. Data Integrity
2. Security
3. Auditability
4. Reliability
5. Maintainability
6. Performance
7. UX
8. Developer Convenience

When tradeoffs exist, always favor the higher priority item.

---

## Architecture Principles

Before implementing any change:

1. Understand existing implementation.
2. Reuse existing patterns.
3. Extend before replacing.
4. Reuse hooks before creating hooks.
5. Reuse components before creating components.
6. Minimize surface area of changes.
7. Preserve backwards compatibility.
8. Avoid unnecessary dependencies.

Always ask:

- Does this already exist?
- Is there a simpler solution?
- Does this affect permissions?
- Does this affect Firestore rules?
- Does this affect auditability?
- Does this affect production behavior?

---

## Architecture Hierarchy

Always prefer:

1. Existing utility
2. Existing hook
3. Existing component
4. Existing page pattern
5. New hook
6. New utility
7. New component
8. New dependency

Never skip levels without justification.

---

## Change Risk Classification

### Low Risk

- Styling
- Labels
- Icons
- Documentation

### Medium Risk

- New pages
- New hooks
- Analytics changes
- New collections

### High Risk

- Authentication
- Roles
- Permissions
- Firestore Rules
- Approval Flow
- Batch Logic
- Placement Status Logic
- Data Import Logic

For High Risk changes:

1. Explain impact.
2. Identify affected files.
3. Explain rollback strategy.
4. Verify security implications.
5. Verify staging before production.

## Pending Changes Flow

1. Committee or admin **proposes** a change (place/unplace/delete/import) → written to `/pendingChanges` with status `pending`
2. A **different** admin approves or rejects
3. Approved changes are applied to `/students`; all steps logged in `/auditLog`

---

## Placement Data Schema

Every student doc in `/students/{id}` carries two independent placement slots:

```js
{
  // ... all roster columns ...
  cohort: '27-Delhi-IB',

  _placed_summer: true,          // boolean
  _placement_summer: {
    date:        '2025-04-10',   // YYYY-MM-DD
    company:     'KPMG',
    role:        'Analyst',
    sector:      'Consulting & Professional Services',
    location:    'Domestic',     // or 'International'
    package:     '10 LPA',       // stipend for summer
    ctcNotes:    '',
    via:         'Summer PPO',   // see VIA_OPTIONS in PlaceModal
    placedAtIso: '2025-04-10T00:00:00.000Z',
  },

  _placed_final: false,
  _placement_final: null,        // same shape as above when filled
}
```

Both slots are independent — a student can have both true simultaneously.

### Cohort active cycle
`/batches/{cohortId}.activeCycle` — `'summer'` or `'final'` (default `'final'`). Controls:
- Which placement filter Roster shows by default
- Which cycle PlaceModal locks to
- Which tab Placed page defaults to

---

## Intel — Recruiter Intelligence

`/intel/{docId}` stores one recruiter-appearance per document. The same company (e.g. KPMG) recruiting at 5 colleges in 3 years = 15 documents. This is intentional and correct.

### Schema

```js
{
  recruiterId:     'ASIANPAINTS',      // normalised uppercase, no spaces — dedup key component
  recruiterName:   'Asian Paints',     // display name
  alias:           'Asian Paints',
  placementYear:   2022,               // number
  academicBatch:   '2020-22',
  placementCycle:  'Finals',           // 'Finals' | 'Summer' | 'Lateral'
  collegeName:     'SPJIMR',
  campus:          '',
  program:         'PGDM',
  sector:          'FMCG',
  function:        '',
  rolesMentioned:  '',
  recruiterType:   '',
  internationalOpp: false,
  internationalLoc: '',
  numberOfOffers:  null,               // number or null
  sourceReport:    'report.pdf',
  sourceType:      'Logo Wall',
  evidence:        '',
  remarks:         '',
  compensation:    '18–24 LPA',
  poc: { name: '', email: '', phone: '' },
  notes:           '',
  importBatch:     'upload-1234-uid',  // UUID from bulk upload
  _dedupKey:       'ASIANPAINTS::SPJIMR::2022::FINALS::PGDM',
  _deleted:        false,              // soft-delete flag
  createdAt:       Timestamp,
  updatedAt:       Timestamp,
  createdBy:       uid,
  updatedBy:       uid,
}
```

### Permission model

| Role | Read | Write (add/edit) | Upload (bulk) | Delete (soft) |
|------|------|-----------------|--------------|--------------|
| `admin` | ✓ | ✓ | ✓ | ✓ |
| `committee` | ✓ | ✓ | ✗ | ✗ |
| `tpo` | ✓ | ✗ | ✗ | ✗ |
| `faculty_coordinator` | ✓ | ✗ | ✗ | ✗ |

Actions: `writeIntel`, `uploadIntel`, `deleteIntel` in `permissions.js`. Page `intel` is in `CONFIGURABLE_PAGES` so access can be toggled via the Admin panel.

### IIFT Benchmark

`useIntel.js` builds an in-memory list of company names from `/students` where `_placed_final` or `_placed_summer` is true and the placement date is within the last 2 calendar years. Each intel record gets `_iiftStatus: 'at_iift' | 'gap'` attached at read time by the exported `classifyIiftStatus(record, iiftNames)` — this is never stored in Firestore.

Matching goes through **`companyMatch.js → matchTier()`**, accepting `'exact'` and `'high'` and rejecting `'weak'`/`null`. It was previously `intel.js → fuzzyMatch()`, which matched on any shared ≥4-character token and therefore counted unrelated companies as placed at IIFT ("State Bank of India" via "ICICI Bank", "Power Finance Corporation" via "SABIC"). `CompanyDrawer.jsx`'s IIFT History tab already used `matchTier`, so the two answers in that drawer now agree.

The join does **not** compare every record against every placed name. That was
1.18M `matchTier` calls and froze the page for 1.1-1.7 s on every recompute.
`buildBenchmarkIndex()` / `matchesBenchmark()` in `companyMatch.js` propose a
small candidate set per record and run the **unchanged** `matchTier` on those —
measured 1,148 ms → 7.6 ms at a realistic 17% match rate, with zero
classification changes. The three candidate sources (shared token, alias
partner, shared squashed prefix) are each load-bearing: `matchTier` rules 4 and
6 fire with **no shared token at all** ("EY"/"Ernst and Young"), and rule 5
fires with no shared token either. Drop one and companies silently stop
matching. `src/__tests__/benchmarkIndex.test.js` runs the old exhaustive scan
alongside the index and asserts they never disagree — if you add a `matchTier`
rule that can fire on some other basis, add a candidate source for it or that
test will fail.

`classifyIiftStatus(record, …)` accepts **either** a plain array of names or a
prebuilt index. Keep the array form: `intel.test.js` and `pipeline.test.js`
both call it that way.

`fuzzyMatch` is retained, unchanged, for the drawer's **All Records** tab only — a different question (which intel rows describe the same recruiter), where a human reads the list. Do not reuse it for benchmark or cross-source matching; new matching logic belongs in `companyMatch.js`.

### Upload flow

1. Admin selects `.xlsx` / `.xls` / `.csv` file in `UploadModal.jsx`
2. XLSX parses first sheet → `parseIntelRows()` maps headers (case-insensitive) to canonical fields
3. Preview shown (first 10 rows, warnings for skipped rows)
4. On confirm: `uploadIntelBatch()` writes in chunks of 499 (Firestore batch limit)
5. Dedup: queries existing docs by `_dedupKey` (in chunks of 30), upserts matches, inserts new
6. Progress bar updates via `onProgress` callback
7. Audit log entry written to `/auditLog` with `type: 'intel_upload'`

---

## Outreach — Apollo contact enrichment

The **Outreach** tab (`/outreach`, `OutreachPage.jsx`) turns LinkedIn profiles into contact cards (name, title, company, work email, mobile, location) via the Apollo API.

**Flow:**
- **Search people** mode: `searchPeople` Cloud Function → Apollo `mixed_people/search` (via `mixed_companies/search` to resolve a company name → org id first). Returns **masked** results (first name + obfuscated last name, title, company, an Apollo person `id` — NO email/phone/LinkedIn). Spends no credits.
- Pick results → **Fetch details** → `enrichContacts` enriches by Apollo `id` (or by pasted LinkedIn URL in "Paste URLs" mode) via `people/match`. Email is synchronous; phone is async — Apollo POSTs it to `apolloPhoneWebhook` minutes later, which fills the card live.

**Cost controls (all enforced server-side):** ≤50 people/call, ≤25 phone reveals/call, rolling ≤600 Apollo calls/hr, **25 phone reveals per person per day**, and a **500 phone reveals/day account-wide** budget. The per-person cap is checked FIRST, so one user cannot drain the shared pool. Both are reserved in a single Firestore transaction and unused slots are refunded after the call; the per-user counter lives at `/config/apolloUsage.phoneByUserDay.<IST-day>.<uid>` (function-write-only). Day keys are bucketed in IST (Asia/Kolkata), matching the analytics. Email enrichment has no per-user cap — only the shared credit budget. Already-enriched contacts are skipped (never pay twice).

**Access:** page `outreach` + action `enrichContacts` are both in `CONFIGURABLE_PAGES`/`CONFIGURABLE_ACTIONS`, default admin|committee, grantable per-role (incl. TPO) via Team Access. `enrichContacts` is enforced in the Cloud Function reading the same `/config/actionAccess` doc the UI reads — a UI mis-grant can never let another role spend money. `outreachContacts` is `hasAnyRole()`-readable (like Intel), admin|committee writable.

Key files: `src/pages/OutreachPage.jsx`, `src/lib/useOutreach.js`, `functions/index.js` (functions), `functions/apolloLimits.js` (pure logic). Contact cards paginate at 30/page.

## Alum Base — alumni directory

`/alum-base` (`AlumBasePage.jsx`) is a searchable directory of **22,427 alumni**
seeded from the master workbook. It is the project's most sensitive dataset, so
read the security model before changing anything here.

### Three independent security layers

Each one holds even if the other two are bypassed. This is deliberate — do not
collapse them into a single check.

1. **The source workbook is sealed.** `storage.rules` denies `alum-base/**` with
   `allow read, write: if false` for **every** role, master admin included.
   There is deliberately **no callable that vends a signed URL** and no
   "admin can download" escape hatch — that is exactly how a whole-corpus leak
   happens. Retrieving the file is an out-of-band act by a project owner via the
   console or Admin SDK, which these rules do not govern.
2. **Contacts live in a subcollection.** Firestore rules gate *documents*, not
   *fields*, so phone and email cannot be hidden on the alum doc. They sit in
   `/alumni/{id}/contact/{docId}`, denied outright without the `alum.contacts`
   scope. TPO and Faculty Incharge may open the page and see names — they can
   never read the subcollection.
3. **`searchText` excludes phone and email.** `buildSearchText()` in
   `src/lib/alumni.js` omits them on purpose, so a search index cannot be used
   to confirm a contact detail the caller may not read. **Do not add them.**

### Access

Page `alumbase` is in `CONFIGURABLE_PAGES`, default
`admin | committee | tpo | faculty_coordinator` — so TPO access is revocable from
the Team Access grid. The six alum actions (`alumContacts`, `alumAssign`,
`alumCalls`, `alumComment`, `alumDnc`, `writeAlum`) are in
`CONFIGURABLE_ACTIONS`, default `admin | committee`.

`importAlum` / `exportAlum` are **deliberately absent** from the configurable
list: moving the whole corpus is not a grid toggle.

### Cohorts and assignment

Alumni are split into **alum cohorts** (year-wise or batch-wise) and assigned to
PC members on the Assignment tab. Two assignment paths exist and both count:

- **Cohort rules** — an alum matches a cohort's year/batch predicate.
- **`manualPcIds`** — a per-alum manual override, for rows added later.

Any code that totals assignments per PC **must count both**. Summing cohort
rules alone ignores 5,969 manually-assigned alumni and reports every PC at zero.

### Identity

`alumniId()` hashes the email into the id alongside name + batch. The workbook
has **521 name+batch collisions, 421 of them genuinely different people** —
without the email hash those records collapse into each other and are lost.

### Performance

The list is filtered, sorted and paged in memory over all 22k rows. Sorting uses
precomputed `nameKey` / `companyKey` fields rather than `localeCompare`, which
measured **56× slower** — a full keystroke went 52.9 ms → 1.92 ms.

Key files: `src/pages/AlumBasePage.jsx`, `src/pages/alum/`, `src/lib/alumni.js`
(pure, 106 unit tests), `src/lib/useAlumni.js`, `src/components/AlumUI.jsx`.
Plan: `docs/ALUM_BASE_PLAN.md`.

---

## Roster — Quick Profile lookup

**Quick Profile** button on the Roster toolbar (`QuickProfileModal.jsx`) is a global candidate lookup **across all cohorts** (uses the full `students` list, not the scoped one). Search any student → a clean profile (name, official email, mobile, course MBA IB/BA, graduating year, 10th/12th/UG scores, work-ex months, most recent company, SIP/Final companies). Download as a professional IIFT-branded PNG (hand-drawn on canvas, zero dependency — `profileCardCanvas.js`) or copy as labelled text. Field extraction is in `studentProfile.js` (pure, unit-tested).

---

## SIP Import (Summer data pre-loaded)

When importing a cohort that has already completed Summers, use the **"Summer (SIP) data already in file"** toggle in the Import modal. The file must include these columns alongside all bio columns:

| Column | Maps to |
|---|---|
| `SIP Status` | `_placed_summer = true` if value is `Placed` |
| `SIP Company` | `_placement_summer.company` |
| `SIP Role` | `_placement_summer.role` |
| `SIP Company Sector` | `_placement_summer.sector` |
| `SIP Company Domain` | `_placement_summer.sector` (fallback) |
| `SIP Roles and Responsibilities` | `_placement_summer.ctcNotes` |
| `Location` | `_placement_summer.location` |
| `DOP` | `_placement_summer.date` |
| `Placed Via` | `_placement_summer.via` |
| `SIP Stipend (In Lakhs/month)` | `_placement_summer.package` |

On approval: SIP columns are stripped from the student doc, `_placed_summer` is set per row, and cohort `activeCycle` is forced to `'final'` automatically.

Logic in `src/lib/PendingChangesContext.jsx` → `parseSipColumns()` and `approveImport()`.

---

## Gemini Integration

- Model: `gemini-2.5-flash` via REST
- Used in `RemapperPage` for auto-mapping CSV headers to canonical columns
- API key: `GEMINI_API_KEY` in **Secret Manager**, read only by the `callGemini` function. Set with `firebase functions:secrets:set GEMINI_API_KEY`. It must never be reintroduced as a `VITE_` variable or placed in `.env.local`.
- Logic in `src/lib/gemini.js`

---

## Google Sheets Sync

- `src/lib/sheetsSync.js` — pushes filtered roster data to a shared Google Sheet
- Cloud Function `pushFilteredToSheet` (region: `asia-south1`) handles the server-side push
- Exposed via `SheetsSyncContext`

---

## /graphify Skill

When the user types `/graphify`, invoke the Skill tool with `skill: "graphify"` before doing anything else. This skill converts any input (code, docs, data) into a knowledge graph. If a `graphify-out/` directory exists in the project, treat any codebase questions as a `/graphify` query against that graph.

---

# Skill Operating System

Claude should proactively select skills before implementation.

---

## find-skills

Use when:

- Unsure which skill applies.
- Complex feature requests.
- Architecture discussions.
- Large debugging sessions.

Purpose:

Discover relevant skills before starting work.

---

## context-canary

Use before:

- Large refactors.
- Data model changes.
- Permission changes.
- Ambiguous requirements.

Purpose:

Identify hidden assumptions, conflicting requirements, and missing context.

Typical workflow:

find-skills
→ context-canary
→ implementation

---

## grill-me

Use for:

- Architecture reviews
- Security reviews
- Permission reviews
- Firestore reviews
- Scalability reviews

Purpose:

Act as principal engineer and challenge the proposed design.

Typical workflow:

context-canary
→ grill-me
→ implementation

---

## junior-to-senior

Use for:

- React reviews
- Hook reviews
- Firebase integration reviews
- Refactoring

Purpose:

Upgrade implementation quality to production-grade standards.

Typical workflow:

implementation
→ junior-to-senior
→ final implementation

---

## caveman

Use when:

- Architecture feels overengineered
- Too many abstractions exist
- Multiple hooks are being introduced
- Refactors are becoming complex

Purpose:

Find the simplest possible solution.

Typical workflow:

grill-me
→ caveman
→ implementation

---

## loop-factory

Use when:

- New modules
- Analytics systems
- Workflow redesigns
- Multi-step migrations
- Major feature development

Purpose:

Create implementation roadmap before coding.

Typical workflow:

context-canary
→ loop-factory
→ implementation

---

## interface-kit

Use when:

- New pages
- New modals
- New dashboards
- New tables
- New admin screens

Purpose:

Maintain UI consistency with PlacementOS patterns.

Typical workflow:

interface-kit
→ implementation

---

## fuck-slop

Use when:

- Documentation
- User-facing copy
- Admin instructions
- Error messages
- Empty states

Purpose:

Remove AI-generated language and improve clarity.

Typical workflow:

draft
→ fuck-slop
→ final content

---

# Recommended Skill Chains

## New Feature

context-canary
→ loop-factory
→ interface-kit
→ junior-to-senior

---

## Security-Sensitive Change

context-canary
→ grill-me
→ implementation
→ junior-to-senior

---

## Firestore Schema Change

context-canary
→ grill-me
→ caveman
→ implementation

---

## Dashboard Development

context-canary
→ loop-factory
→ interface-kit
→ junior-to-senior

---

## Refactor

grill-me
→ caveman
→ junior-to-senior

---

## Documentation

draft
→ fuck-slop

---

# Self Review Process

Before completing any implementation:

1. Review for simpler solutions.
2. Review security implications.
3. Review role impacts.
4. Review Firestore impacts.
5. Review mobile responsiveness.
6. Review auditability.
7. Remove unused imports.
8. Verify backwards compatibility.
9. Verify staging behavior.
10. Verify consistency with existing patterns.

Never complete medium or high-risk work without a self-review.

## Git / Commit Conventions

- Branch: `main` (single branch, push directly)
- Always stage specific files — never `git add -A`
- Commit message format: short imperative title, then body if needed
- Co-author line: `Co-Authored-By: Claude <noreply@anthropic.com>` (use the model actually used, e.g. `Claude Opus 5`)
- Deploy to staging before production; never push to production without explicit user confirmation
