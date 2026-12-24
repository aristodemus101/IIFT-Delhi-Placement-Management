# Architecture

PlacementOS is a React + Firebase SPA for cohort-scoped placement operations:
roster and imports, an approval workflow, placements, recruiter intelligence,
contact enrichment, an alumni directory, and analytics.

This document describes the system's **shape**. For rules of engagement see
[`../CLAUDE.md`](../CLAUDE.md); for authorization see [`IAM.md`](IAM.md), which
is normative.

---

## Stack

- **Frontend:** React 18, React Router v6, Vite
- **Backend:** Firebase Auth (Google Sign-In only), Firestore, Storage, Cloud
  Functions (region `asia-south1`), Hosting
- **Utilities:** PapaParse (CSV), XLSX (spreadsheets), Lucide (icons)
- **AI:** Gemini 2.5 Flash, for Remapper column auto-mapping only
- **External:** Apollo API, for contact enrichment

Node 22 is a hard floor — `firebase-tools` v16+ refuses to run on Node 20, and
Cloud Functions run `nodejs22`.

## Environment selection

`src/lib/firebase.js` picks the project by hostname and exports `ENVIRONMENT`.

| Environment | Project | When |
|---|---|---|
| Staging | `placement-mgmt-staging` | `localhost`, staging host |
| Production | `placement-management-6133f` | production domain |

**`localhost` always hits staging.** There is a single `npm run build`; the
environment is resolved at runtime, not at build time.

---

## Core domain model

Everything is scoped to an approved cohort.

- `batches/{cohortId}` — the source of truth for visible cohorts. Also carries
  `activeCycle` (`'summer'` | `'final'`), which drives default filters and
  which cycle PlaceModal locks to.
- `students/{id}` — the student record, including `cohort`. Carries two
  independent placement slots, `_placement_summer` and `_placement_final`; a
  student can hold both at once.
- `students/{id}/pay/{payId}` — salary detail, **admin-only read and write**.
  A subcollection because Firestore rules gate documents, not fields.
- `pendingChanges/{id}` — proposals awaiting approval.
- Roles, templates, opportunities, intel, outreach contacts, alumni and audit
  data each live in their own collection (full table in `CLAUDE.md`).

Cohort ids are `yearCode-Campus-Programme`, e.g. `27-Delhi-IB`. Helpers are in
`src/lib/batch.js`.

## Scope model

Scope is hierarchical and backend-driven: **cycle → graduating year → campus →
programme**. `src/lib/BatchContext.jsx` derives the options from approved cohort
docs and exposes the selection; pages read it to filter their views.

---

## Authorization

Authorization is **scope-based**, not role-based. A role maps to a set of scopes
(`students.write`, `placements.approve`, `alum.contacts`, …) and every check asks
whether the caller holds the scope the operation needs.

The matrix lives in **three places that tests keep in sync**:

| Where | What |
|---|---|
| `src/lib/iam.js` | Role → scope matrix. Pure data, no Firebase imports. |
| `firestore.rules` | The authoritative layer. |
| `functions/iam.js` | Server-side callables. |

`src/__tests__/iamParity.test.js` asserts the scope engine agrees with the legacy
tables for every pre-existing role across every action, page and field. If a
matrix change moves an existing role's access, that test fails.

Client-side checks (`src/lib/usePermissions.js`) gate the **UI only** — they
exist so nobody is shown a control that would fail. They are never a security
boundary.

Three `/config/*` override docs let an admin restrict access further at runtime
via the Team Access grid. They can only narrow, never grant more than `admin`.

---

## Import and approval flow

Imports are deliberately two-step, so no single person can write student records:

1. A user proposes an import from the Roster UI.
2. The proposal is written to `pendingChanges` with status `pending`.
3. A **different** admin approves it (nobody approves their own).
4. Approval creates or updates `batches/{cohort}`.
5. Approved rows are written to `students/{id}` with the required cohort field.

Student writes are only valid when the cohort already exists in `batches`, which
keeps the UI and the rules aligned. Every step is appended to `auditLog`.

A replace-import **inserts then deletes**, never the reverse — a failure
mid-operation must not leave the cohort empty.

---

## UI structure

The shell is `src/components/Layout.jsx`: sidebar nav, scope chips, role chip.
Pages consume shared scope through `BatchContext`.

| Route | Page | Notes |
|---|---|---|
| `/` | DashboardPage | Summary stats |
| `/roster` | RosterPage | Roster, import, Quick Profile |
| `/placed` | PlacedPage | Placed students, unplace |
| `/activity` | ActivityPage | Opportunities / pipeline |
| `/intel` | IntelPage | Recruiter intelligence |
| `/outreach` | OutreachPage | Apollo enrichment, SPOC marking |
| `/alum-base` | AlumBasePage | 22,427-record alumni directory |
| `/analytics` | AnalyticsPage | Trends, TPO, Apollo usage |
| `/tpo` | TpoPage | TPO outreach |
| `/remapper` | RemapperPage | CSV column remapper (Gemini) |
| `/approvals` | ApprovalsPage | Approval queue |
| `/admin` | AdminPage | Team Access, page/action grid, cohorts |
| `/about` | AboutPage | Build info |

Page access is enforced by `PageGate` in `App.jsx` **and** in Firestore rules.

Shared primitives are in `src/components/UI.jsx` (`Btn`, `Input`, `Select`,
`Badge`, `Modal`, `Table`, `PageHeader`) and `src/components/AlumUI.jsx`
(`SearchBox`, `Combobox`, `Chip`, `SkeletonRows`, `Toast`, `Pager`).

---

## Data flow and caching

The app is read-heavy in the UI and write-restricted in the backend.

Firestore's IndexedDB persistent cache is enabled in `firebase.js`
(`persistentLocalCache` + `persistentMultipleTabManager`). On top of that,
`src/lib/firestoreCache.js` provides two patterns:

- **`useLiveCollection`** — one shared socket per collection; survives unmount,
  so switching tabs does not re-fetch.
- **`useCachedCollection`** — fetch once, refresh on demand.

Alum Base additionally holds a module-level cache keyed by uid with a shared
in-flight promise, so concurrent mounts issue one read.

Large lists are filtered, sorted and paged **in memory**. Sorting uses
precomputed sort keys rather than `localeCompare`, which measured 56× slower.

---

## Cloud Functions

All in `asia-south1`. **Functions and rules do NOT deploy via the GitHub Actions
pipeline** — pushing to `main` ships Hosting only. Deploy them by hand.

| Function | Kind | Purpose |
|---|---|---|
| `pushFilteredToSheet` | onCall | Push filtered roster to the Playground Sheet |
| `enrichContacts` | onCall | Apollo enrichment; spends credits; cap-enforced |
| `searchPeople` | onCall | Apollo people search; masked results; no credits |
| `apolloPhoneWebhook` | onRequest | Apollo's async phone callback; token-guarded |
| `bootstrapOwnRole` | onCall | Creates a first-login role doc |
| IAM callables | onCall | `createPcGroup`, `upsertMember`, … |

Pure cap/dedup logic lives in `functions/apolloLimits.js`, unit-tested from
`src/__tests__/apolloLimits.test.js`.

Apollo secrets (`APOLLO_API_KEY`, `APOLLO_WEBHOOK_TOKEN`) live only in Secret
Manager — never in the client, Firestore, or git.

---

## Security model

Layered, with Firestore rules as the last line of defence.

1. **Allowlist** — `config/authorizedUsers` gates first login. Master admins
   bypass it in code; everyone else is blocked without it.
2. **Role doc** — `/roles/{uid}`. **Client creation is denied outright**; only
   `bootstrapOwnRole` mints one. A user with `active === false` is signed out.
3. **Scopes** — checked in rules and in every callable.
4. **Document-level partitioning** — anything that must be hidden from a role
   that can read the parent lives in a subcollection (`students/*/pay`,
   `alumni/*/contact`), because rules cannot hide fields.
5. **Storage** — default deny. `alum-base/**` is sealed with
   `allow read, write: if false` for every role, master admin included.
6. **Server-side cost control** — Apollo caps are enforced in the function, not
   the UI, reading the same `/config/actionAccess` doc the UI reads. A UI
   mis-grant can never let another role spend money.
7. **Audit** — `auditLog` is append-only.

### Known open finding

Student `package` (CTC) is still stored on `_placement_final` /
`_placement_summer` across ~424 records, so a committee member can read it via a
direct SDK call even though the UI treats it as admin-only. The
`students/{id}/pay` gate exists and is tested, but the data has not been migrated
and `PlacedPage.jsx` still reads the field directly. Tracked in a comment in
`firestore.rules`.

---

## Testing

```bash
npx vitest run          # unit + parity suites
npm run test:rules      # Firestore rules against the emulator (needs a JDK)
```

`tests/rules/current.test.js` is a **characterization** suite: it pins what the
rules did before the IAM rebuild, so a change that moves an existing role's
access fails loudly. Run it before touching `firestore.rules`.

---

## Deployment

Two independent tracks:

| What | How | Trigger |
|---|---|---|
| Frontend (Hosting) | GitHub Actions | push to `main` |
| Functions + rules | manual `firebase deploy` | a human |

```bash
# Track 2, after changing functions/ or firestore.rules:
firebase use production
firebase deploy --only functions,firestore:rules --project production
firebase use staging   # switch back so `npm run dev` hits staging
```

The pipeline tags the next patch above the highest existing semver tag and
creates a GitHub Release. Production is live only when the run reports
`✓ completed success` — a green build with a failed deploy step does not update
the site.
