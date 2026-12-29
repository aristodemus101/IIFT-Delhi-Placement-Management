# Alum Base — implementation plan

Status: **SHIPPED**. Built, deployed to production and seeded with the real
master workbook (22,427 alumni). This document is kept as the design record and
rationale — particularly §2–3, which explain *why* the security model is shaped
the way it is. For what the code does today, see `../CLAUDE.md` → *Alum Base*.

---

## 1. What this is

A shared alumni directory the Placement Committee uses to find alumni, split
them between PCs, call them, log outcomes, and leave notes for each other.

Source: `Alum Database (1).xlsx` → **10,036 alumni**, 53 columns.

The build prompt (`IIFT_Alum_Base_Build_Prompt.md`) describes a 22,427-row,
6-sheet workbook (`IIFT_Alum_Base_Master.xlsx`) that does not exist here. We
build against the file we actually have and keep the schema open so the richer
workbook can be imported later without a migration.

### Data profile (measured, not assumed)

| Field | Coverage |
|---|---|
| Name | 10,036 (100%) |
| email_id | 8,548 (85.2%) |
| Mobile Phone No. | 7,421 (73.9%) |
| Company / Position | 6,701 (66.8%) |
| Label (program + batch) | 6,455 (64.3%) — 6,034 parse cleanly |
| Current Location | 6,306 (62.8%) |
| LinkedIn Link | 872 (8.7%) |
| Course End Year | 6,451 — range **1963–2025** |

Also measured: 65 duplicate emails, 7 rows with multi-value phone.

**`Only Alum DB.xlsx` is rejected as a source.** Its `SPOC` column is polluted
with roll numbers (`2025-2A`, `44A`) rather than PC names — only ~2 real names
appear. It is a working sheet, not a master.

---

## 2. Security model (the core requirement)

> "no one should be able to download the entire alum excel file from the
> storage"

Three independent layers, each sufficient alone:

### Layer 1 — Storage is a sealed archive

The workbook is uploaded to `alum-base/source/` for provenance, and
**every client read is denied outright**:

```
match /alum-base/{allPaths=**} {
  allow read, write: if false;   // Admin SDK / console only
}
```

No role, not even master admin, can fetch it through the client SDK. There is
no signed-URL path and no callable that vends one. Retrieval is a deliberate
out-of-band act via the Firebase console.

### Layer 2 — Firestore holds rows, never the file

The app reads **documents**, never the workbook. Losing a row ≠ losing the
corpus.

### Layer 3 — Bulk egress is gated separately from reading

`alum.read` (see the list) is a different scope from `alum.export` (take it
away). Export is **admin-only** and runs server-side so it is auditable.

### Contact-field protection

`alum.contacts` gates phone/email. For a user without it, the server must
never return those fields — search included. Firestore rules cannot filter
*fields*, so (§5) contacts live in a **subcollection** that rules deny
wholesale. This is the one place where the spec's "the server must not leak
it" cannot be met by rules on a flat document.

---

## 3. Role mapping

The spec predates the scope-based IAM rebuild. Its Admin / PC / Viewer tiers
map onto our seven roles via **new `alum.*` scopes**.

| Scope | Allows | admin | officers | committee | tpo | faculty |
|---|---|---|---|---|---|---|
| `alum.read` | list + profiles | ✓ | ✓ | ✓ | ✓ | ✓ |
| `alum.assign` | assign/unassign PCs | ✓ | ✓ | ✓ | — | — |
| `alum.contacts` | **see phone/email** | ✓ | ✓ | ✓ | — | — |
| `alum.calls` | log calls | ✓ | ✓ | ✓ | — | — |
| `alum.comment` | post comments | ✓ | ✓ | ✓ | — | — |
| `alum.dnc` | mark do-not-contact | ✓ | ✓ | ✓ | — | — |
| `alum.write` | edit/add/delete records | ✓ | ✓ | — | — | — |
| `alum.import` | bulk import | ✓ | — | — | — | — |
| `alum.export` | **bulk export** | ✓ | — | — | — | — |

tpo + faculty get read-only (the spec's Viewer), with **no contacts** — they
are outside the PC. Officers get record editing; import/export stay admin-only
because they are whole-corpus operations.

The matrix must be updated in **all three places** the parity tests keep in
sync: `src/lib/iam.js`, `functions/iam.js`, `firestore.rules` — plus the
`EXPECTED` literal in `src/__tests__/iam.test.js`.

---

## 4. Collections

| Path | Holds | Read | Write |
|---|---|---|---|
| `/alumni/{id}` | Non-contact fields: name, batch, program, campus, company, role, domain, location, linkedin, flags, `callStatus`, counters | `alum.read` | `alum.write` |
| `/alumni/{id}/contact/private` | **phone[], email[]** | `alum.contacts` | `alum.write` |
| `/alumni/{id}/comments/{cid}` | author, body, createdAt | `alum.read` | `alum.comment` |
| `/alumni/{id}/calls/{cid}` | pc, status, note, loggedBy | `alum.read` | `alum.calls` |
| ~~`/alumniAssignments/{alumId_pc}`~~ | — | — | — | **Never built.** Assignment became a cohort *rule* over passing year (`alumCohortAssignments`) plus a per-alum `manualPcIds` override, so no per-(alum × PC) doc is needed. Its rule block was removed; `tests/rules/alumBase.test.js` pins the path as denied. |
| `/config/alumAccess` | per-feature overrides | `alum.read` | admin |

**Why contacts are a subcollection:** Firestore rules gate documents, not
fields. A flat `alumni` doc containing `phone` would be fully readable by
anyone with `alum.read` — the UI could hide it, but the API would still serve
it, breaking the spec's explicit requirement. A subcollection is the only way
rules alone can enforce this.

### Document ID

`li-<linkedin-handle>` when LinkedIn exists, else
`n-<name-slug>-<batch|na>`, with `-2`/`-3` on collision. IDs never change
(spec rule). Deterministic, so re-running the seed is idempotent.

### Derived fields written at seed time

- `searchText` — lower-cased `name company role location domain batch program campus`, for the AND-per-word search. **Excludes phone/email**, so a user without `alum.contacts` cannot find someone by number even by brute-force querying.
- `batch` / `program` parsed from `Label` (e.g. `MBA (IB) 2016` → 2016 / `MBA (IB)`), falling back to `Course End Year`.
- `hasPhone` / `hasEmail` booleans — let filter chips work without exposing values.

---

## 5. Build order

1. **Scopes + rules** — `alum.*` in iam.js / functions/iam.js / firestore.rules, `EXPECTED` updated, storage.rules sealed. Also fix storage.rules, which still says `['admin','committee']` and would deny the new officer roles.
2. **Rules tests first** — extend `tests/rules/` to prove: contacts denied without the scope, export refused, assignment allowed for PC roles, storage path denied to everyone. Red before green.
3. **Seed script** — `scripts/seedAlumBase.mjs`, dry-run by default like every other script in `scripts/`. Parses, dedupes, derives, writes in ≤499 batches, audit-logs.
4. **Storage upload** — workbook to the sealed path, verified unreachable.
5. **Data layer** — `src/lib/useAlumni.js` + pure helpers in `src/lib/alumni.js` (parse/normalise/search/status-priority), unit-tested.
6. **UI** — `src/pages/AlumBasePage.jsx` + `src/pages/alum/*`, reusing `UI.jsx` primitives only.
7. **Route + nav** — `/alum-base`, `PageGate`, sidebar entry.

---

## 6. UX decisions (where I depart from the prompt)

The prompt says "use your own judgement on integration" and you asked for best
practice over the prompt's letter.

- **~~Virtualised table, not 50-row pages.~~ NOT WHAT SHIPPED.** This bullet planned continuous scroll over a virtualised `Table`. Both halves were wrong: `Table` in `UI.jsx` has never been virtualised (it renders one `<tr>` per row), and the page shipped with the prompt's numbered pager after all — `AlumBasePage.jsx` defaults to 50 rows with a `Pager` and page-size options. Paging is also what keeps the plain `Table` viable at 22k rows. The prompt's *invariant* is kept: opening a profile never loses scroll/filter/sort.
- **Contacts revealed per-field, not dumped.** Even with `alum.contacts`, the row shows a presence icon; the number appears in the profile behind a copy action. Reading one number is a normal act; the UI should not render 10,000 of them into the DOM where a select-all copies the corpus.
- **Debounced search at 250 ms** (as specified) over a precomputed `searchText`, client-side after the initial load.
- **No "Preview as PC".** It implies a client-side permission switch, which invites exactly the "hidden button = secure" mistake the spec warns against. An admin can read the matrix in Team Access instead.
- **Call-status priority** implemented as a pure, unit-tested function (10 statuses, strongest wins), recomputed on every call write.

---

## 7. Deploy consequences

This touches `firestore.rules`, `storage.rules` and `functions/` — none of
which ship via the GitHub Actions pipeline. A **manual Track-2 deploy** is
required, and the feature is half-broken without it (UI visible, reads
denied). Frontend and rules must go out together.

---

## 8. Open questions

1. **Assignments have no seed data.** The clean workbook has no usable PC column, so every alum starts unassigned and the 28 PCs assign from scratch. The prompt's acceptance numbers (5,969 assigned, 1,907 with call status, 6,955 call logs) refer to the missing Master workbook and **cannot be met** from this file. Confirm that is expected.
2. **PC roster.** The prompt wants 28 named PCs with "(me)" on the signed-in user's own. We have `pcGroups` + `roles`, so PC identity can come from there rather than a new `pcs` collection — but only members who have signed in exist. Seed a `pcs` list, or derive from `config/authorizedUsers`?
3. **Batch coverage.** Only 64% of rows have a parseable batch/program; 36% will show "—" and fall outside batch-range filters. Acceptable, or should unparseable rows be flagged for cleanup?
