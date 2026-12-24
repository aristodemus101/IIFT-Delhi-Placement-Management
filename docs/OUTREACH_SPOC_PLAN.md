# Outreach — per-person phone limits + Primary SPOC

Status: **SHIPPED**. Both changes are live: per-person phone caps (25/person/day
alongside 500/day account-wide) and Primary SPOC / Important marking with
filtering and a dedicated tab. Kept as the design record.

---

## 1. Phone-reveal limits

### Today

| Cap | Value | Scope | Where |
|---|---|---|---|
| `MAX_PHONE_REVEALS_PER_CALL` | 25 | per **call** | `apolloLimits.js` |
| `DEFAULT_DAILY_PHONE_BUDGET` | 250 | account-wide **per day** | `apolloLimits.js` |

The 25 is **per call**, not per day — so one person can submit four calls of
25 and take 100 of the account's 250 before lunch. There is no per-person
cap at all.

### Wanted

| Cap | Value | Scope |
|---|---|---|
| Per person | **25 / day** | each user |
| Account-wide | **500 / day** | everyone combined |

### How

`config/apolloUsage` already stores `phoneByDay.<day>` (delivered) and
`phoneRequestedByDay.<day>` (in flight). Add a parallel per-user map:

```
phoneByUserDay: { "2026-12-20": { "<uid>": 7 } }
```

Both checks run in the **same transaction** that already reserves the
account budget (fixed in v1.0.174), so a burst of concurrent calls cannot
slip past either cap. The per-person check runs **first**: hitting your own
limit should say so, not report the shared pool as exhausted.

New pure function in `apolloLimits.js`, unit-tested like the rest:

```js
checkPerUserPhoneBudget(usedTodayByUser, requested, perUserLimit)
```

`MAX_PHONE_REVEALS_PER_CALL` stays at 25 — with a 25/day personal cap it can
never bind first, but it stays as a guard on a single malformed submission.

### UI

The tracker bar gains a personal counter beside the account one:

```
[ 18/25 your phone reveals today ]  [ 212/500 account-wide ]
```

Reaching either disables the phone toggle with the reason stated, rather
than letting someone submit and be refused by the server.

---

## 2. Primary SPOC

### What it is

One contact per company is the person the committee actually deals with.
Today every contact is flat: 9,035 rows with no way to say "this is the one".

### Data

One new field on `/outreachContacts/{id}`:

```js
isPrimarySpoc: boolean
spocMarkedBy:  uid
spocMarkedAt:  timestamp
```

**Not** a separate collection: it is one boolean on a row that already
exists, and a join would make every list render slower for nothing.

**One primary per company.** Marking a new one clears the previous, in a
batch, so the invariant cannot drift. A company with no primary is normal —
most will have none.

### Rules

`outreachContacts` is already `hasAnyRole()`-readable and admin|committee
writable. Marking a SPOC is ordinary committee work, so it needs no new
scope — but the write must be **narrow**: the existing rule allows a full
document overwrite, so a "mark SPOC" action could silently rewrite a phone
number. Add a field-limited update path for the three SPOC fields.

### UI

1. **A third tab** beside Contacts and Companies: **Primary SPOCs** — one row
   per company that has one, so the committee can see its actual contact
   list at a glance.
2. **A star control on every contact row**, filled when primary.
3. **A filter chip**, "Primary SPOC only", alongside the existing filters.
4. **Highlighting**: a primary row gets a left accent rule and its star in
   the accent colour — not a full-row tint, which is already used for
   do-not-contact in Alum Base and would read as a warning.

---

## Build order

1. `apolloLimits.js` — `checkPerUserPhoneBudget`, limits to 25/500, unit tests.
2. `functions/index.js` — per-user counter inside the existing transaction.
3. Rules — narrow SPOC write path, tests first.
4. `useOutreach.js` — `setPrimarySpoc`, clearing the previous in a batch.
5. `OutreachPage.jsx` — star control, filter chip, Primary SPOCs tab.
6. Deploy: functions → rules → frontend.

## What must not break

- The account-wide reservation stays atomic (v1.0.174).
- A person at their personal cap gets a message about **their** limit.
- Marking a SPOC must not be able to overwrite contact details.
- Existing contacts have no `isPrimarySpoc`; absent must read as false.
