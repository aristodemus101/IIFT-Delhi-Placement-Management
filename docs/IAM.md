# IAM rebuild — PC groups, officer roles and scopes

Status: **design, approved for phased implementation.** Supersedes the
role-string model in `src/lib/permissions.js` + `src/lib/usePermissions.js`.

> This system is **live, with real placement data**. Every phase below keeps
> the existing role checks working; the old path is removed only once the new
> one is proven in production. No phase is a flag-day cutover.

## 1. What exists today

Not a greenfield. The current model is already substantial, and the rebuild
must preserve its behaviour rather than guess at it.

| Piece | Where | What it does |
|---|---|---|
| `roles/{uid}` | Firestore | `{ role, isMasterAdmin, email, displayName }` |
| Role strings | `permissions.js` | `admin`, `committee`, `tpo`, `faculty_coordinator` |
| Page access | `PAGE_ACCESS` | route → roles |
| Action access | `ACTION_ACCESS` | action → roles |
| Field access | `FIELD_DEFAULTS` | sensitive field (ctc, stipend) → roles |
| Runtime overrides | `config/pageAccess`, `config/actionAccess`, `config/rolePermissions` | master admin widens/narrows within a hardcoded floor |
| Allowlist | `config/authorizedUsers` | `{ emails[], roleMap{} }`, gates sign-in |
| Master admin | `isMasterAdmin` flag + `MASTER_ADMIN_EMAILS` | role management |
| Audit | `auditLog/{id}` | append-only, admin-created |
| Cohorts | `batches/{batchId}` | **student** batches, not PC cohorts |

### What it lacks, and why this rebuild exists

1. **No concept of a PC cohort.** There is no record that a person belongs to
   the 2026-2028 Placement Committee. A member added in 2024 is
   indistinguishable from one added last week.
2. **Nothing expires.** Access ends only when someone remembers to revoke it
   one person at a time. There is no handover action.
3. **No officers.** Convener, Treasurer and Assistant to the Convener do not
   exist. Today they are all `committee`, or all `admin`, so the committee's
   actual hierarchy is invisible to the system.
4. **Authority is a single string.** `role === 'admin'` short-circuits every
   check in `usePermissions`, so "can edit a student" and "can manage people"
   cannot be separated.
5. **Bootstrap writes its own role.** `roles/{uid}` is client-writable on
   create (`allow create: if request.auth.uid == uid`), with the allowlist
   enforced *client-side* in `AuthContext.loadRole`. A direct SDK call can
   create its own role doc; the `roleMap` lookup that picks the role is also
   client-side. This is the most serious gap and §5 closes it.

## 2. Model

### 2.1 PC group — a committee cohort

Distinct from `batches/` (student cohorts). A PC group says who *administers*;
a batch says which students are *administered*. Overloading one for the other
would mean a 2026-2028 PC could not manage the 2025-2027 batch, which is wrong.

```
pcGroups/{groupId}            groupId = 'PC2628' for 2026-2028
  label        string         'PC 2026-2028'
  startYear    number          2026
  endYear      number          2028
  tenureEnd    timestamp       2028-06-30T23:59:59Z   -- end of June, endYear
  active       bool            the live authorization flag
  createdAt / createdBy / deactivatedAt / deactivatedBy
```

Per the approved scope, groups are **organisational + tenure only**: belonging
to `PC2628` does not restrict which students or opportunities you can see.
Scoping data by cohort would touch every query, index and rule in the app and
would need an explicit exemption for cross-cohort analytics; that is a separate
decision, deliberately not taken here.

### 2.2 Roles

The four existing roles stay, with three new officer roles added **beside**
`committee` as first-class roles (per the approved decision).

| role | group? | Notes |
|---|---|---|
| `admin` | no | Unchanged. Operational owner of the data. |
| `committee` | yes | Unchanged floor. Default for a new PC member. |
| `convener` | yes | **New.** PC head. |
| `treasurer` | yes | **New.** |
| `assistant_convener` | yes | **New.** |
| `tpo` | no | Unchanged. Standing, outside any PC. |
| `faculty_coordinator` | no | Unchanged. Standing, outside any PC. |

`isMasterAdmin` stays a **flag, not a role**, exactly as today — it is
orthogonal to the role and marks who may manage people.

The three officers hold *identical* scopes: every committee permission plus
the elevated ones. They are separate roles for accountability, display and
audit attribution, not as a power gradient. Encoding a hierarchy between them
would mean inventing one the committee does not enforce.

### 2.3 Scopes

Scopes are the rebuild's substance: authorization stops being a role string
compared in twenty places and becomes a capability set.

```
students.read      students.write      students.delete
placements.propose placements.approve
analytics.read     export.read
intel.read         intel.write         intel.upload      intel.delete
outreach.read      outreach.write      outreach.enrich
tpo.write          tpo.viewAll
financials.read                        -- ctc / stipend
iam.read           iam.write           -- the roster itself
```

Role → scope mapping lives in exactly one place per tier (`src/lib/iam.js`,
`firestore.rules`, `functions/iam.js`), and a test asserts all three agree.

| scope | committee | officers | admin | tpo | faculty |
|---|---|---|---|---|---|
| students.read | Y | Y | Y | - | - |
| students.write | - | Y | Y | - | - |
| students.delete | - | - | Y | - | - |
| placements.propose | Y | Y | Y | - | - |
| placements.approve | - | Y | Y | - | - |
| analytics.read | Y | Y | Y | - | Y |
| export.read | Y | Y | Y | - | - |
| intel.read | Y | Y | Y | Y | Y |
| intel.write | Y | Y | Y | - | - |
| intel.upload / delete | - | Y | Y | - | - |
| outreach.read | Y | Y | Y | Y | Y |
| outreach.write | Y | Y | Y | - | - |
| outreach.enrich | Y | Y | Y | - | - |
| tpo.write | - | - | Y | Y | - |
| tpo.viewAll | - | - | Y | - | Y |
| financials.read | - | - | Y | - | - |
| iam.read | - | Y | Y | - | Y |
| iam.write | master admins only — see below | | | | |

**`iam.write` is the `isMasterAdmin` flag, not a role scope.** Any role may
carry the flag; the flag alone grants it. This preserves today's semantics.

Two behaviour changes this introduces, both deliberate and both worth
reviewing:
- **An officer can approve placements and delete intel; a plain committee
  member cannot.** Today `approveChange` is admin-only, so a Convener has to
  be made `admin` to review proposals — which also grants student deletion.
  This separates the two.
- **`financials.read` (CTC, stipend) stays admin-only**, matching
  `FIELD_DEFAULTS` today. Officers do *not* get it by default; the master
  admin can still grant it via config, exactly as now.

### 2.4 Compatibility: the old config docs keep working

`config/pageAccess`, `config/actionAccess` and `config/rolePermissions` remain
authoritative overrides during the rebuild. The new resolver reads scopes
**then** applies those documents, so the Team Access grid a master admin
already uses keeps working unchanged. Phase 5 migrates the grid to scopes;
until then both paths are live and a test asserts they agree.

### 2.5 Claims as a cache

Scopes are minted as custom claims so rules authorize without a document read
— today every single rule calls `get(/roles/$(uid))`, which is a billed read
per operation. Claims remove that for the common path.

Because a claim goes stale for up to an hour:
- routine reads/writes trust the claim;
- **destructive and IAM operations** additionally confirm `roles/{uid}.active`
  with a live read;
- deactivation revokes refresh tokens so the browser must re-auth.

## 3. Server-side surface

New callables in `functions/iam.js` (this repo already has callables, so this
adds no new infrastructure):

| function | caller | does |
|---|---|---|
| `createPcGroup` | master admin | creates `pcGroups/{id}` |
| `deactivatePcGroup` | master admin | ends tenure; cascades to members; revokes tokens |
| `upsertMember` | master admin | sets role/office/group; mints claims; invites if no account yet |
| `deactivateMember` | master admin | revokes access + tokens |
| `syncClaims` | master admin | re-mint claims from Firestore (repair) |
| `claimInvite` | any signed-in | server-side allowlist + role assignment on first sign-in |

Each re-derives authority from **Firestore, not the caller's claims**, refuses
to remove the last active master admin, and appends to `auditLog`.

`claimInvite` is what closes the §1.5 bootstrap gap: `roles/{uid}` becomes
`allow create: if false`, and role assignment moves server-side where the
allowlist cannot be bypassed.

## 4. Phases

Each phase ships independently, is reversible, and leaves the app working.

- **Phase 0 — model + tests.** `src/lib/iam.js` (scope matrix, pure data) and
  its tests. Nothing wired. No behaviour change.
- **Phase 1 — resolver behind a shim.** `usePermissions` resolves scopes, with
  `canAccessPage` / `canDo` / `fieldVisible` kept as wrappers so **no call
  site changes**. Tests assert old and new agree for all seven roles across
  every page, action and field.
- **Phase 2 — rules.** `firestore.rules` gains scope helpers; `pcGroups` added;
  officer roles added to `hasRole()` / `hasAnyRole()`. Deployed **before** any
  client change. Rules tests, which this repo does not yet have, are written
  here.
- **Phase 3 — functions + bootstrap fix.** `functions/iam.js`; `roles/{uid}`
  create locked to `false`; `claimInvite` takes over sign-in bootstrap.
- **Phase 4 — UI.** Officer roles and PC groups in the Admin page: create a
  cohort, add members with roles, end a tenure. **Done.**
- **Phase 5 — retire the old path.** Migrate the Team Access grid to scopes;
  remove the parallel resolver once production confirms parity. *Not started —
  the grid still drives `config/pageAccess` / `actionAccess` /
  `rolePermissions` on the four original roles, which continue to work.*

### Status

Phases 0-4 are implemented and committed on `feature/iam-rebuild`. Nothing has
been deployed: `firestore.rules` and `functions/iam.js` both need a deploy,
**rules first**, before the Committees UI can do anything in production.

The role grid does not yet offer the three officer roles as columns
(`CONFIGURABLE_ROLES` is still `committee` / `faculty_coordinator` / `tpo`).
Officers get their access from the scope matrix, so the grid is only needed to
*override* it; adding them there is part of phase 5.

Rules deploy before dependent app code at every step.

## 5. Risks

- **R1 — live data.** Mitigated by the shim in Phase 1: the new resolver must
  agree with the old one for every existing role before anything is removed.
- **R2 — bootstrap hole (existing, not introduced).** `roles/{uid}` is
  client-creatable today with a client-side allowlist. Phase 3 closes it. Until
  then it remains exactly as risky as it is now — the rebuild does not widen
  it, and this should be prioritised.
- **R3 — tenure is not enforced** (approved decision). `tenureEnd` is stored
  and surfaced; ending a cohort is manual. A forgotten handover leaves a PC
  with full access indefinitely. Switching to enforced expiry later is a
  one-line rule change plus a test flip.
- **R4 — no rules tests exist in this repo.** 864 client tests, zero emulator
  tests, so `firestore.rules` is currently unverified. Phase 2 adds them;
  until then rule changes are the least-protected part of the system.
- **R5 — 25 pre-existing test failures** in `layout.test.jsx` — *fixed in
  phase 4.* Node 22 exposes an experimental global `localStorage` that is
  undefined without `--localstorage-file`, and it shadows jsdom's, so
  `window.localStorage` was undefined. Restored with a polyfill in
  `src/__tests__/setupLocalStorage.js`, loaded via `setupFiles`.
