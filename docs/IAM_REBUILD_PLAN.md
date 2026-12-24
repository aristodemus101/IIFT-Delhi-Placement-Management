# Team Access rebuild — plan

Status: **SHIPPED**. The scope engine, the three PC offices and the Team Access
rebuild are all live. This is the design record; the normative reference for the
model as built is [`IAM.md`](IAM.md).

---

## 1. What you asked for

- Team Access reorganised **group-wise**: committees as cards, expand one to
  manage the people inside it.
- **Keep** TPO, Faculty Incharge and Master Admin as they are.
- **Consolidate everything else**, in the UI *and* the backend, against the
  two PC rosters (PC2527, PC2628).
- Remove redundant components, clear and rewrite the backend.
- Implement **Convener / Treasurer / Assistant to the Convener**.
- The simplest, most intuitive IAM the app can have.

---

## 2. Live state (measured on production, not assumed)

| Thing | Reality |
|---|---|
| `roles` docs | **29** — 20 committee, 5 admin, 2 tpo, 2 faculty |
| `pcGroups` | **0 docs** — the Committees UI has no data to show |
| Officer roles in use | **none** — nobody is convener/treasurer/assistant |
| `config/authorizedUsers` | 35 emails, roleMap **has 35 entries but none match a PC member** |
| Config docs | **3 separate**: `permissions`, `actionAccess`, `rolePermissions` |
| CLAUDE.md roster | **Stale** — lists 20 users; production has 29 and PC2628 already has roles |

### Drift that matters

- **5 PC2527 members are allow-listed but have no role doc**: `arnav_d27`,
  `dev_ba27`, `lakshyc_d27`, `rahulm_d27`, `shibanee_ba27`. They can sign in
  and would be bootstrapped from `roleMap` — which has no entry for them, so
  what they get is undefined.
- **No member carries a `groupId`**, so nobody belongs to a committee. Every
  one of the 29 is currently floating.
- `preeti.tak@iift.edu` is allow-listed with no role doc (the other spelling,
  `preetitak@iift.edu`, is the live faculty account).
- `mebackup513@gmail.com` holds `faculty_coordinator` and is in neither roster.

---

## 3. The redundancy to remove

`AdminPage.jsx` is **1,015 lines** and `CommitteesSection.jsx` another 523.
Between them they render **four** overlapping ways to grant access:

1. `CommitteesSection` — committees + members (new, empty in production)
2. A **flat member table** — every person again, with a role dropdown
3. **Page / action grids** — per-role page and action toggles
4. **Field visibility** — per-role field toggles

(2) duplicates (1) entirely. (3) and (4) are role-wide switches that sit
*beside* the per-person list, so "where do I change what Bobba can see?" has
two different answers depending on whether the thing is a page or a person.

**Three Firestore config docs** back these: `config/permissions` (pages,
actions, fields), `config/actionAccess`, `config/rolePermissions`. The first
already holds all three sections, so the other two are historical.

---

## 4. The rebuilt model

### One idea: a person is a member of a committee, with a role

Everything else is derived. No parallel flat list, no separate grids.

```
pcGroups/PC2628          the committee
  └── members            people, each with a role + optional overrides
```

### Roles (unchanged keys — `faculty_coordinator` is never renamed)

| Role | Scope set | Where it lives |
|---|---|---|
| `admin` | everything except `iam.write` | standing, outside committees |
| `convener` | officer | inside a committee |
| `treasurer` | officer | inside a committee |
| `assistant_convener` | officer | inside a committee |
| `committee` | base | inside a committee |
| `tpo` | own outreach + read intel/alumni | standing — **untouched** |
| `faculty_coordinator` | oversight, read-only | standing — **untouched** |

`isMasterAdmin` stays a **flag**, not a role, and keeps its own rules.

The three officer roles hold **identical** scopes. They are separate roles for
accountability and audit attribution, not a power gradient — already the
documented intent in docs/IAM.md §2.2.

### Config consolidation

Three docs collapse to **one**: `config/accessOverrides`, with
`{ pages, actions, fields }`. `permissions` already has this exact shape, so
this is mostly a rename plus folding in the two strays, with a migration that
reads all three and writes one.

**Overrides stay role-wide.** Per-person permission overrides were in the
original Alum Base spec, but adding a second place where access is decided is
precisely the complexity you are asking me to remove. One answer to "what can
this person do?": their role, plus the committee they are in.

---

## 5. The new Team Access UI

A single screen, three stacked regions, no tabs:

```
┌─ Committees ────────────────────────────────────────────┐
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐   │
│  │ PC 2026–28   │  │ PC 2025–27   │  │  + New       │   │
│  │ 14 members   │  │ 15 members   │  │              │   │
│  │ ●●●●●●●●     │  │ ●●●●●●●      │  │              │   │
│  │ Active       │  │ Lapsed       │  │              │   │
│  └──────────────┘  └──────────────┘  └──────────────┘   │
└─────────────────────────────────────────────────────────┘
        ↓ click a card to expand it in place
┌─ PC 2026–28 · 14 members ───────────────────────────────┐
│  Bobba Devishwar Reddy    bobba_d28@…    [Convener  ▾]  │
│  Devjit A S               devjit_d28@…   [Committee ▾]  │
│  …                                                      │
│  + Add member                                           │
└─────────────────────────────────────────────────────────┘
┌─ Standing roles ────────────────────────────────────────┐
│  TPO · Faculty Incharge · Admin — outside any committee │
└─────────────────────────────────────────────────────────┘
```

- Cards show member count, an avatar strip, and tenure state.
- **One card expands at a time**, in place — no modal, no route change.
- A role is changed with a dropdown on the member row; it saves immediately
  with a toast + Undo, never a separate "Save" button to forget.
- Standing roles (TPO, Faculty, Admin) are a separate region, because they are
  not in a committee and pretending otherwise would be a lie.
- Field visibility and page/action overrides move behind an **Advanced**
  disclosure, collapsed by default: they are rarely touched and currently
  dominate the screen.

---

## 6. Build order

1. **Backend migration script** (dry-run first, as always)
   - create `pcGroups/PC2527` and `pcGroups/PC2628`
   - set `groupId` on all 29 members from the two rosters
   - create role docs for the 5 allow-listed PC members who have none
   - fold `actionAccess` + `rolePermissions` into `config/accessOverrides`
   - rewrite `config/authorizedUsers.roleMap` so first login bootstraps correctly
   - audit-logged; idempotent
2. **Rules + callables** for the consolidated config doc, tests first.
3. **New `TeamAccessPage`** replacing `AdminPage`'s access half; delete the
   flat member table and `CommitteesSection`.
4. **Tests**: rules, the migration's pure parts, and the UI.
5. **CLAUDE.md** — the authorised-users table is stale; replace it with the
   two rosters.

---

## 7. Decisions taken

1. **Officers: build the roles, assign later.** The three officer roles and the
   UI to set them ship now; everyone stays `committee` until a human assigns
   them from the new screen. No guessing who holds which office.
2. **The 5 PC2527 members with no role doc** (`arnav_d27`, `dev_ba27`,
   `lakshyc_d27`, `rahulm_d27`, `shibanee_ba27`) get `committee` role docs in
   PC2527. Today they are allow-listed with no role, so what they receive on
   first login is undefined — this closes that hole.
3. **The 4 `_d27` admins keep `admin`.** Nobody loses access during a
   migration. The officer roles become available but unused; moving someone is
   a separate, deliberate act from the new UI.
4. **`mebackup513@gmail.com` stays** as faculty_coordinator.
5. **Both committees stay active.** Tenure is displayed, never enforced
   (docs/IAM.md §5 R3).

### What this means for the migration

It is **additive only**. It creates committees, fills in `groupId`, creates 5
missing role docs and consolidates config. It never changes an existing
member's role and never removes access. That is the property the tests pin.
