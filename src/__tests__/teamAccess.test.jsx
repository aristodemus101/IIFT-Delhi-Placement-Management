// @vitest-environment jsdom
/**
 * Team Access — the rebuilt committee-first screen.
 *
 * Replaces committees.test.jsx, which covered CommitteesSection: that
 * component plus the flat member table beside it were two ways to do the same
 * thing, so both are gone. These tests carry the behaviour that still matters
 * onto the single screen that replaced them.
 */
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within, waitFor } from '@testing-library/react'
import TeamAccessSection from '../pages/admin/TeamAccessSection'

afterEach(cleanup)

const GROUPS = [
  { groupId: 'PC2628', label: 'PC 2026-28', startYear: 2026, endYear: 2028, active: true },
  { groupId: 'PC2527', label: 'PC 2025-27', startYear: 2025, endYear: 2027, active: false },
]

const MEMBERS = [
  { uid: 'u1', email: 'bobba_d28@iift.edu', displayName: 'Bobba Devishwar Reddy', role: 'committee', title: 'convener', groupId: 'PC2628' },
  { uid: 'u2', email: 'devjit_d28@iift.edu', displayName: 'Devjit A S', role: 'committee', groupId: 'PC2628' },
  { uid: 'u3', email: 'arnav_d27@iift.edu', displayName: 'Arnav Joshi', role: 'committee', groupId: 'PC2527', pendingFirstLogin: true },
  { uid: 'u4', email: 'divyaansh_d27@iift.edu', displayName: 'Divyaansh Mehta', role: 'admin', isMasterAdmin: true },
  { uid: 'u5', email: 'sonali@iift.edu', displayName: 'Sonali', role: 'tpo' },
  { uid: 'u6', email: 'preetitak@iift.edu', displayName: 'Preeti Tak', role: 'faculty_coordinator' },
]

const noop = async () => {}
const base = {
  groups: GROUPS, members: MEMBERS, isMasterAdmin: true, currentUid: 'u4', busy: false,
  onSetRole: noop, onAddMember: noop, onRemoveMember: noop, onCreateGroup: noop, onToggleMaster: noop,
}

const renderIt = (over = {}) => render(<TeamAccessSection {...base} {...over} />)

describe('committee cards', () => {
  it('shows one card per committee with its member count', () => {
    renderIt()
    expect(screen.getByText('PC 2026-28')).toBeTruthy()
    expect(screen.getByText(/2 members/)).toBeTruthy()
  })

  it('marks a committee that has ended', () => {
    renderIt()
    expect(screen.getByText('Ended')).toBeTruthy()
  })

  it('prompts when a committee has no officer yet', () => {
    renderIt()
    expect(screen.getByText(/no officers yet/)).toBeTruthy()
  })

  it('counts the officers when there are some', () => {
    renderIt()
    expect(screen.getByText(/1 officer$/)).toBeTruthy()
  })

  it('is collapsed until a card is clicked', () => {
    renderIt()
    expect(screen.queryByText('bobba_d28@iift.edu')).toBeNull()
    fireEvent.click(screen.getByText('PC 2026-28'))
    expect(screen.getByText('bobba_d28@iift.edu')).toBeTruthy()
  })

  it('expands one committee at a time', () => {
    renderIt()
    fireEvent.click(screen.getByText('PC 2026-28'))
    expect(screen.getByText('bobba_d28@iift.edu')).toBeTruthy()
    fireEvent.click(screen.getByText('Standing roles'))
    expect(screen.queryByText('bobba_d28@iift.edu')).toBeNull()
    expect(screen.getByText('sonali@iift.edu')).toBeTruthy()
  })

  it('reports expansion state to assistive tech', () => {
    renderIt()
    const card = screen.getByText('PC 2026-28').closest('button')
    expect(card.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(card)
    expect(card.getAttribute('aria-expanded')).toBe('true')
  })
})

describe('standing roles are their own card', () => {
  it('is collapsed until clicked, like a committee', () => {
    renderIt()
    expect(screen.queryByText('sonali@iift.edu')).toBeNull()
    fireEvent.click(screen.getByText('Standing roles'))
    expect(screen.getByText('sonali@iift.edu')).toBeTruthy()
    expect(screen.getByText('preetitak@iift.edu')).toBeTruthy()
    expect(screen.getByText('divyaansh_d27@iift.edu')).toBeTruthy()
  })

  it('does not mix committee members in', () => {
    renderIt()
    fireEvent.click(screen.getByText('Standing roles'))
    expect(screen.queryByText('bobba_d28@iift.edu')).toBeNull()
  })

  it('closes a committee when standing roles opens', () => {
    renderIt()
    fireEvent.click(screen.getByText('PC 2026-28'))
    expect(screen.getByText('bobba_d28@iift.edu')).toBeTruthy()
    fireEvent.click(screen.getByText('Standing roles'))
    expect(screen.queryByText('bobba_d28@iift.edu')).toBeNull()
  })
})

describe('invited people get their own card', () => {
  it('separates those who have never signed in', () => {
    renderIt()
    expect(screen.getByText('Invited')).toBeTruthy()
    expect(screen.getByText(/1 allow-listed, not signed in yet/)).toBeTruthy()
    // ...and they are NOT counted inside their committee.
    fireEvent.click(screen.getByText('PC 2025-27'))
    expect(screen.queryByText('arnav_d27@iift.edu')).toBeNull()
  })

  it('lists them when expanded', () => {
    renderIt()
    fireEvent.click(screen.getByText('Invited'))
    expect(screen.getByText('arnav_d27@iift.edu')).toBeTruthy()
  })
})

describe('changing a role', () => {
  it('saves an office immediately and offers an undo', async () => {
    const onSetTitle = vi.fn().mockResolvedValue()
    renderIt({ onSetTitle })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.change(screen.getByLabelText('Office for Devjit A S'), { target: { value: 'treasurer' } })
    await waitFor(() => expect(onSetTitle).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'u2' }), 'treasurer',
    ))
    expect(await screen.findByText(/is now Treasurer/)).toBeTruthy()
    expect(screen.getByText('Undo')).toBeTruthy()
  })

  it('clears an office back to plain membership', async () => {
    const onSetTitle = vi.fn().mockResolvedValue()
    renderIt({
      onSetTitle,
      members: [{ uid: 'o1', email: 'o@iift.edu', displayName: 'Officer', role: 'committee', title: 'convener', groupId: 'PC2628' }],
    })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.change(screen.getByLabelText('Office for Officer'), { target: { value: '' } })
    await waitFor(() => expect(onSetTitle).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'o1' }), null,
    ))
  })

  it('restores the previous role when undo is used', async () => {
    const onSetRole = vi.fn().mockResolvedValue()
    renderIt({ onSetRole })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.change(screen.getByLabelText('Role for Devjit A S'), { target: { value: 'convener' } })
    fireEvent.click(await screen.findByText('Undo'))
    await waitFor(() => expect(onSetRole).toHaveBeenLastCalledWith(
      expect.objectContaining({ uid: 'u2' }), 'committee',
    ))
  })

  it('offers the three offices as a separate field from the role', () => {
    renderIt()
    fireEvent.click(screen.getByText('PC 2026-28'))
    const offices = [...screen.getByLabelText('Office for Devjit A S').options].map((o) => o.text)
    expect(offices).toEqual(['No office', 'Convener', 'Treasurer', 'Assistant to the Convener'])
    // ...and inside a committee there is exactly ONE role.
    const roles = [...screen.getByLabelText('Role for Devjit A S').options].map((o) => o.text)
    expect(roles).toEqual(['Committee Member'])
  })

  it('shows an officer by their office, not a separate role', () => {
    renderIt({
      isMasterAdmin: false,
      members: [{ uid: 'o2', email: 'o2@iift.edu', displayName: 'Chief', role: 'committee', title: 'convener', groupId: 'PC2628' }],
    })
    fireEvent.click(screen.getByText('PC 2026-28'))
    expect(screen.getByText('Convener')).toBeTruthy()
  })

  it('always includes the member\'s current role, even an unusual one', () => {
    renderIt({
      members: [{ uid: 'x', email: 'odd@iift.edu', displayName: 'Odd', role: 'tpo', groupId: 'PC2628' }],
    })
    fireEvent.click(screen.getByText('PC 2026-28'))
    const opts = [...screen.getByLabelText('Role for Odd').options].map((o) => o.value)
    expect(opts).toContain('tpo')
  })

  it('reports a failure instead of pretending it saved', async () => {
    const onSetRole = vi.fn().mockRejectedValue(new Error('Permission denied'))
    renderIt({ onSetRole })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.change(screen.getByLabelText('Role for Devjit A S'), { target: { value: 'convener' } })
    expect(await screen.findByText('Permission denied')).toBeTruthy()
  })
})

describe('what a non-master is shown', () => {
  it('shows roles as read-only badges, with no controls', () => {
    renderIt({ isMasterAdmin: false })
    fireEvent.click(screen.getByText('PC 2026-28'))
    expect(screen.queryByLabelText('Role for Devjit A S')).toBeNull()
    expect(screen.getByText('Convener')).toBeTruthy()
    expect(screen.queryByText('New committee')).toBeNull()
    expect(screen.queryByText('Add member')).toBeNull()
  })
})

describe('safety', () => {
  it('never offers to remove yourself', () => {
    renderIt()
    fireEvent.click(screen.getByText('Standing roles'))
    expect(screen.queryByLabelText('Remove divyaansh_d27@iift.edu')).toBeNull()
    expect(screen.getByLabelText('Remove sonali@iift.edu')).toBeTruthy()
  })

  it('offers the master-admin toggle only on admins', () => {
    renderIt()
    fireEvent.click(screen.getByText('Standing roles'))
    expect(screen.getByLabelText(/master admin/i)).toBeTruthy()
    expect(screen.queryByLabelText(/Make sonali@iift.edu master admin/)).toBeNull()
  })

  it('flags someone who has never signed in', () => {
    renderIt()
    fireEvent.click(screen.getByText('Invited'))
    expect(screen.getByText('Has not signed in yet')).toBeTruthy()
  })

  it('can suspend a member without removing them', async () => {
    const onSetActive = vi.fn().mockResolvedValue()
    renderIt({ onSetActive })
    fireEvent.click(screen.getByText('PC 2026-28'))
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    fireEvent.click(screen.getByLabelText('Suspend devjit_d28@iift.edu'))
    await waitFor(() => expect(onSetActive).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 'u2' }), false,
    ))
    window.confirm.mockRestore()
  })

  it('shows a suspended member as suspended, and offers restore', () => {
    renderIt({
      members: [{ uid: 's1', email: 'x@iift.edu', displayName: 'Susp', role: 'committee', groupId: 'PC2628', active: false }],
    })
    fireEvent.click(screen.getByText('PC 2026-28'))
    expect(screen.getByText('Suspended — cannot sign in')).toBeTruthy()
    expect(screen.getByLabelText('Restore x@iift.edu')).toBeTruthy()
  })
})

describe('adding a member', () => {
  it('sends the email, name and role for the open committee', async () => {
    const onAddMember = vi.fn().mockResolvedValue()
    renderIt({ onAddMember })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.click(screen.getByText('Add member'))
    fireEvent.change(screen.getByPlaceholderText('name_d28@iift.edu'), { target: { value: 'New@IIFT.edu' } })
    fireEvent.change(screen.getByPlaceholderText('Full name'), { target: { value: 'New Person' } })
    fireEvent.click(screen.getByText('Add to team'))
    await waitFor(() => expect(onAddMember).toHaveBeenCalledWith(expect.objectContaining({
      email: 'new@iift.edu', displayName: 'New Person', role: 'committee', groupId: 'PC2628',
    })))
  })

  it('refuses an invalid email rather than sending it', () => {
    const onAddMember = vi.fn()
    renderIt({ onAddMember })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.click(screen.getByText('Add member'))
    fireEvent.change(screen.getByPlaceholderText('name_d28@iift.edu'), { target: { value: 'not-an-email' } })
    fireEvent.click(screen.getByText('Add to team'))
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy()
    expect(onAddMember).not.toHaveBeenCalled()
  })

  it('reports a server refusal', async () => {
    const onAddMember = vi.fn().mockRejectedValue(new Error('Already a member'))
    renderIt({ onAddMember })
    fireEvent.click(screen.getByText('PC 2026-28'))
    fireEvent.click(screen.getByText('Add member'))
    fireEvent.change(screen.getByPlaceholderText('name_d28@iift.edu'), { target: { value: 'x@iift.edu' } })
    fireEvent.click(screen.getByText('Add to team'))
    expect(await screen.findByText('Already a member')).toBeTruthy()
  })
})

describe('creating a committee', () => {
  it('previews the id and tenure, defaulting the end year', () => {
    renderIt()
    fireEvent.click(screen.getByText('New committee'))
    fireEvent.change(screen.getByLabelText('Start year'), { target: { value: '2027' } })
    expect(screen.getByText('PC2729')).toBeTruthy()
    expect(screen.getByText(/ends June 2029/)).toBeTruthy()
  })

  it('lets the end year be set independently', async () => {
    const onCreateGroup = vi.fn().mockResolvedValue()
    renderIt({ onCreateGroup })
    fireEvent.click(screen.getByText('New committee'))
    fireEvent.change(screen.getByLabelText('Start year'), { target: { value: '2027' } })
    fireEvent.change(screen.getByLabelText('End year'), { target: { value: '2031' } })
    fireEvent.click(screen.getByText('Create'))
    await waitFor(() => expect(onCreateGroup).toHaveBeenCalledWith({
      groupId: 'PC2731', label: 'PC 2027-2031', startYear: 2027, endYear: 2031,
    }))
  })

  it('refuses an end year that is not after the start', () => {
    renderIt()
    fireEvent.click(screen.getByText('New committee'))
    fireEvent.change(screen.getByLabelText('Start year'), { target: { value: '2027' } })
    fireEvent.change(screen.getByLabelText('End year'), { target: { value: '2026' } })
    expect(screen.getByText('Create').disabled).toBe(true)
  })
})
