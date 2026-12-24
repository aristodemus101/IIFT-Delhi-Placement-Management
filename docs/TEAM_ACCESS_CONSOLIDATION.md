# Team Access — final consolidation

Status: **SHIPPED**. The duplicate member table is gone; the page is now
committee cards + Standing roles + Invited, with collapsible Page/Action access
and Field visibility sections. Kept as the design record.

## The problem

The page still has **two** ways to manage the same people, which is the exact
fault the last rebuild was meant to remove. I deleted the flat member table
and missed this one.

| Section | What it does |
|---|---|
| **Committees / Standing roles** | add a person, set their role, suspend, remove |
| **Authorized Users** | add a person, set their role, remove — again |

Both write the same two places. `upsertMember` (functions/iam.js) already
says so in its own comment:

> Always keep the allowlist in step: it is what lets them sign in at all, and
> what assigns the role on first login.

So the allowlist is **not** a separate concept a person must manage. It is a
consequence of membership. The second list is a 35-row wall that fills the
page and can drift from the first.

## What `upsertMember` already handles

Verified by reading the callable, not assumed:

- writes `config/authorizedUsers.emails` + `roleMap` (dot-escaped keys)
- invites someone who has never signed in (`status: 'invited'`) instead of failing
- refuses to remove the last master admin, including self-demotion
- leaves `isMasterAdmin` untouched unless explicitly supplied
- audit-logs every change

Nothing in the Authorized Users section does anything this does not.

## The shape

One screen, one idea: **a person belongs to a group**.

```
┌─ Team ──────────────────────── [ + Add person ] [ + New committee ] ─┐
│  ┌─────────────┐ ┌─────────────┐ ┌─────────────┐ ┌───────────────┐  │
│  │ PC 2026-28  │ │ PC 2025-27  │ │ Standing    │ │ Not signed in │  │
│  │ 14 members  │ │ 15 members  │ │ 6 people    │ │ 5 invited     │  │
│  └─────────────┘ └─────────────┘ └─────────────┘ └───────────────┘  │
└──────────────────────────────────────────────────────────────────────┘
          ↓ one expands at a time, in place
┌─ PC 2026-28 · 14 members ───────────────────── [ + Add member ] ─────┐
│  Bobba Devishwar Reddy   bobba_d28@…   [Convener ▾]      ⊘  ⊖        │
└──────────────────────────────────────────────────────────────────────┘
```

- **One "Add person" control at the top**, which asks for email, name, and
  where they go: a committee (with a role) or a standing role. That single
  dialog replaces both "Add member" and "Add User".
- **Invited** people — allow-listed, never signed in — get their own card
  rather than being mixed into the committees, because "has access but has not
  used it" is a real state worth seeing.
- Everything else (role change, suspend, remove, master-admin toggle) stays
  on the member row where it already is.

## What is removed

- The `Authorized Users` section (~135 lines) and its handlers.
- `authUserEmails` / `authUserRoles` state and the `authorize()` path that
  duplicated `upsertMember`.

## What must not break

1. Adding someone must still allow-list them — now via `upsertMember`, which
   already does it.
2. A person who has never signed in must still be addable (the `invited` path).
3. The last-master-admin guard must still hold.
4. `faculty_coordinator` is never renamed.
5. No existing member loses access during the change: this is a UI
   consolidation, with **no migration and no writes**.

## Backend check

No backend change is required. The allowlist already has exactly one writer
that matters (`upsertMember`); removing the second UI removes a second caller,
not a second source of truth.
