// @vitest-environment jsdom
/**
 * CommitteesSection UI tests.
 *
 * What a master admin is shown versus what everyone else is shown, and that
 * destructive actions state their consequence and require a typed
 * confirmation. The panel is a courtesy layer — firestore.rules and the
 * callables are the enforcement point — so these assert that no control is
 * offered which the server would refuse.
 */
import React from 'react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react'

vi.mock('../lib/usePcGroups', () => ({
  iamErrorMessage: (e) => e?.message || 'Something went wrong. Try again.',
  usePcGroups: () => ({}),
}))

import CommitteesSection from '../pages/admin/CommitteesSection'

const ts = (iso) => ({ toDate: () => new Date(iso) })

const CURRENT = {
  id: 'PC2628', groupId: 'PC2628', label: 'PC 2026-2028',
  startYear: 2026, endYear: 2028, active: true,
  tenureEnd: ts('2028-06-30T23:59:59Z'),
}
const LAPSED = {
  id: 'PC2325', groupId: 'PC2325', label: 'PC 2023-2025',
  startYear: 2023, endYear: 2025, active: true,
  tenureEnd: ts('2025-06-30T23:59:59Z'),
}
const ENDED = {
  id: 'PC2224', groupId: 'PC2224', label: 'PC 2022-2024',
  startYear: 2022, endYear: 2024, active: false,
  tenureEnd: ts('2024-06-30T23:59:59Z'),
}

const MEMBERS = [
  { uid: 'u1', email: 'aditi_d28@iift.edu', displayName: 'Aditi Sharma', role: 'convener', groupId: 'PC2628', active: true },
  { uid: 'u2', email: 'rohan_ba28@iift.edu', displayName: 'Rohan Gupta', role: 'treasurer', groupId: 'PC2628', active: true },
  { uid: 'u3', email: 'neha_d28@iift.edu', role: 'committee', groupId: 'PC2628', active: true },
  { uid: 'm1', email: 'master@iift.edu', displayName: 'Master', role: 'admin', groupId: null, active: true, isMasterAdmin: true },
]

function setup(props = {}) {
  const fns = {
    createGroup: vi.fn().mockResolvedValue({ groupId: 'PC2729', label: 'PC 2027-2029' }),
    endTenure: vi.fn().mockResolvedValue({ groupId: 'PC2628', deactivatedMembers: 3 }),
    upsertMember: vi.fn().mockResolvedValue({ status: 'created', email: 'x@iift.edu', role: 'committee' }),
    removeMember: vi.fn().mockResolvedValue({ uid: 'u3', active: false }),
  }
  const groups = props.groups || [CURRENT]
  const utils = render(
    <CommitteesSection
      groups={groups}
      activeGroups={groups.filter(g => g.active !== false)}
      lapsedGroups={props.lapsedGroups || []}
      currentGroup={props.currentGroup || CURRENT}
      members={props.members || MEMBERS}
      isMasterAdmin={props.isMasterAdmin ?? true}
      {...fns}
    />,
  )
  return { ...utils, ...fns }
}


// Both the section header and each modal expose a button with the same
// accessible name, so these pick the right one: the section control opens the
// modal, and the modal's own button is the last in document order.
const lastButton = (re) => {
  const all = screen.getAllByRole('button', { name: re })
  return all[all.length - 1]
}
const openAddMember = () =>
  fireEvent.click(screen.getAllByRole('button', { name: /add member/i })[0])
const submitAddMember = () => lastButton(/^add member$/i)
const endTenureCta = () => lastButton(/^end tenure$/i)

beforeEach(() => { vi.clearAllMocks() })
afterEach(() => cleanup())

describe('what each viewer is shown', () => {
  it('offers a master admin the management controls', () => {
    setup()
    expect(screen.getByRole('button', { name: /new committee/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /add member/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /end tenure/i })).toBeTruthy()
  })

  it('shows a non-master the roster with no controls at all', () => {
    setup({ isMasterAdmin: false })
    expect(screen.queryByRole('button', { name: /new committee/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /add member/i })).toBeNull()
    expect(screen.queryByRole('button', { name: /end tenure/i })).toBeNull()
    // The committee itself is still visible.
    expect(screen.getByText('PC 2026-2028')).toBeTruthy()
    expect(screen.getByText(/Aditi Sharma/)).toBeTruthy()
  })

  it('names the office beside each officer', () => {
    setup()
    expect(screen.getByText('Convener')).toBeTruthy()
    expect(screen.getByText('Treasurer')).toBeTruthy()
  })

  it('shows the member count and tenure date', () => {
    setup()
    expect(screen.getByText(/3 members/)).toBeTruthy()
    expect(screen.getByText(/Tenure to/)).toBeTruthy()
  })

  it('marks a committee that has ended and drops its controls', () => {
    setup({ groups: [ENDED] })
    expect(screen.getByText('Ended')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /end tenure/i })).toBeNull()
  })

  it('prompts when a committee has no officer assigned', () => {
    setup({ members: [{ uid: 'u3', email: 'n@iift.edu', role: 'committee', groupId: 'PC2628', active: true }] })
    expect(screen.getByText(/No Convener, Treasurer or Assistant assigned/i)).toBeTruthy()
  })

  it('says so when a committee is empty', () => {
    setup({ members: [] })
    expect(screen.getByText(/No members yet/i)).toBeTruthy()
  })

  it('guides a master admin when there are no committees', () => {
    setup({ groups: [] })
    expect(screen.getByText(/Create one, then add its members/i)).toBeTruthy()
  })

  it('leaves out the invitation to create for a non-master', () => {
    setup({ groups: [], isMasterAdmin: false })
    expect(screen.getByText(/No committees yet\./i)).toBeTruthy()
    expect(screen.queryByText(/Create one, then add/i)).toBeNull()
  })

  // Tenure is not enforced server-side, so this banner is the only thing that
  // surfaces a forgotten handover.
  it('warns about a cohort past its tenure that is still active', () => {
    setup({ groups: [LAPSED], lapsedGroups: [LAPSED] })
    expect(screen.getByText(/past the end of tenure but still active/i)).toBeTruthy()
    expect(screen.getByText('Tenure ended')).toBeTruthy()
  })

  it('excludes removed people from the roster', () => {
    setup({ members: [...MEMBERS, { uid: 'gone', email: 'gone@iift.edu', role: 'committee', groupId: 'PC2628', active: false }] })
    expect(screen.queryByText(/gone@iift\.edu/)).toBeNull()
  })
})

describe('adding a member', () => {
  it('sends the email, role and committee', async () => {
    const { upsertMember } = setup()
    openAddMember()

    fireEvent.change(screen.getByLabelText(/email address/i), {
      target: { value: 'kabir_d29@iift.edu' },
    })
    fireEvent.change(screen.getByLabelText(/^role$/i), { target: { value: 'convener' } })
    fireEvent.click(submitAddMember())

    await waitFor(() => expect(upsertMember).toHaveBeenCalledWith(expect.objectContaining({
      email: 'kabir_d29@iift.edu', role: 'convener', groupId: 'PC2628',
    })))
  })

  it('explains what a role grants before it is given', async () => {
    setup()
    openAddMember()
    // Committee is the default.
    expect(screen.getByText(/Can propose placement changes but not approve them/i)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/^role$/i), { target: { value: 'convener' } })
    expect(screen.getByText(/plus approve placement changes/i)).toBeTruthy()

    fireEvent.change(screen.getByLabelText(/^role$/i), { target: { value: 'faculty_coordinator' } })
    expect(screen.getByText(/Read-only oversight/i)).toBeTruthy()
  })

  it('omits the committee picker for a standing role', async () => {
    const { upsertMember } = setup()
    openAddMember()
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'tpo@iift.edu' } })
    fireEvent.change(screen.getByLabelText(/^role$/i), { target: { value: 'tpo' } })

    expect(screen.queryByLabelText(/^committee$/i)).toBeNull()
    fireEvent.click(submitAddMember())
    await waitFor(() => expect(upsertMember).toHaveBeenCalledWith(expect.objectContaining({
      role: 'tpo', groupId: undefined,
    })))
  })

  it('will not submit without an email', () => {
    setup()
    openAddMember()
    expect(submitAddMember().disabled).toBe(true)
  })

  it('reports a server refusal', async () => {
    const { upsertMember } = setup()
    upsertMember.mockRejectedValue({ message: 'PC2628 has ended.' })
    openAddMember()
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'a@iift.edu' } })
    fireEvent.click(submitAddMember())
    expect((await screen.findByRole('alert')).textContent).toContain('PC2628 has ended.')
  })

  it('confirms an invite differently from a direct add', async () => {
    const { upsertMember } = setup()
    upsertMember.mockResolvedValue({ status: 'invited', email: 'future@iift.edu', role: 'committee' })
    openAddMember()
    fireEvent.change(screen.getByLabelText(/email address/i), { target: { value: 'future@iift.edu' } })
    fireEvent.click(submitAddMember())
    expect((await screen.findByRole('status')).textContent)
      .toMatch(/invited.*first time they sign in/i)
  })

  // A lapsed cohort stays selectable but must not be the default.
  it('defaults to the current cohort and marks a lapsed one', () => {
    setup({ groups: [LAPSED, CURRENT], lapsedGroups: [LAPSED], currentGroup: CURRENT })
    openAddMember()
    const picker = screen.getByLabelText(/^committee$/i)
    expect(picker.value).toBe('PC2628')
    const options = within(picker).getAllByRole('option').map(o => o.textContent)
    expect(options[options.length - 1]).toMatch(/tenure ended/i)
  })
})

describe('creating a committee', () => {
  it('previews the id and tenure before creating', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /new committee/i }))
    expect(screen.getByText(/Tenure runs to the end of June/i)).toBeTruthy()
  })

  it('blocks a duplicate', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: /new committee/i }))
    fireEvent.change(screen.getByLabelText(/starting year/i), { target: { value: '2026' } })
    expect(screen.getByText(/already exists/i)).toBeTruthy()
    expect(screen.getByRole('button', { name: /create committee/i }).disabled).toBe(true)
  })

  it('creates with the chosen years', async () => {
    const { createGroup } = setup()
    fireEvent.click(screen.getByRole('button', { name: /new committee/i }))
    fireEvent.change(screen.getByLabelText(/starting year/i), { target: { value: '2027' } })
    fireEvent.click(screen.getByRole('button', { name: /create committee/i }))
    await waitFor(() => expect(createGroup).toHaveBeenCalledWith(2027, 2029, 'PC 2027-2029'))
  })
})

describe('destructive actions require a typed confirmation', () => {
  it('states how many people lose access, and waits for the word', async () => {
    const { endTenure } = setup()
    fireEvent.click(screen.getByRole('button', { name: /end tenure/i }))

    const dialog = await screen.findByText(/3 people lose access immediately/i)
    expect(dialog).toBeTruthy()
    expect(endTenure).not.toHaveBeenCalled()

    const cta = endTenureCta()
    expect(cta.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/type END to confirm/i), { target: { value: 'END' } })
    expect(cta.disabled).toBe(false)
    fireEvent.click(cta)
    await waitFor(() => expect(endTenure).toHaveBeenCalledWith('PC2628'))
  })

  it('says plainly when a committee is empty', async () => {
    setup({ members: [] })
    fireEvent.click(screen.getByRole('button', { name: /end tenure/i }))
    expect(await screen.findByText(/No one is in this committee/i)).toBeTruthy()
  })

  it('cancels without calling the server', async () => {
    const { endTenure } = setup()
    fireEvent.click(screen.getByRole('button', { name: /end tenure/i }))
    await screen.findByText(/3 people lose access/i)
    fireEvent.click(screen.getByRole('button', { name: /^cancel$/i }))
    expect(endTenure).not.toHaveBeenCalled()
  })

  it('removes a member after confirmation', async () => {
    const { removeMember } = setup()
    fireEvent.click(screen.getByLabelText('Remove neha_d28@iift.edu'))
    await screen.findByText(/come off the authorized-users list/i)
    fireEvent.change(screen.getByLabelText(/type REMOVE to confirm/i), { target: { value: 'REMOVE' } })
    fireEvent.click(screen.getByRole('button', { name: /remove access/i }))
    await waitFor(() => expect(removeMember).toHaveBeenCalledWith('u3'))
  })

  it('rejects a mistyped confirmation word', async () => {
    const { endTenure } = setup()
    fireEvent.click(screen.getByRole('button', { name: /end tenure/i }))
    await screen.findByText(/3 people lose access/i)
    fireEvent.change(screen.getByLabelText(/type END to confirm/i), { target: { value: 'ENDD' } })
    expect(endTenureCta().disabled).toBe(true)
    expect(endTenure).not.toHaveBeenCalled()
  })

  // Mirrors the server-side lockout guard, so the button is not offered when
  // the call would be refused anyway.
  it('will not offer to remove the only master admin', () => {
    setup({
      members: [{
        uid: 'm1', email: 'master@iift.edu', role: 'convener',
        groupId: 'PC2628', active: true, isMasterAdmin: true,
      }],
    })
    expect(screen.getByLabelText('Remove master@iift.edu').disabled).toBe(true)
  })

  it('offers removal when a second master admin exists', () => {
    setup({
      members: [
        { uid: 'm1', email: 'm1@iift.edu', role: 'convener', groupId: 'PC2628', active: true, isMasterAdmin: true },
        { uid: 'm2', email: 'm2@iift.edu', role: 'admin', groupId: null, active: true, isMasterAdmin: true },
      ],
    })
    expect(screen.getByLabelText('Remove m1@iift.edu').disabled).toBe(false)
  })
})
