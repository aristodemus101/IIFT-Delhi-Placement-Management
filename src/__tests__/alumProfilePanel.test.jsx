// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('../lib/AuthContext', () => ({ useAuth: () => ({ user: { uid: 'user-1' } }) }))
vi.mock('../lib/usePermissions', () => ({ usePermissions: () => ({ canDo: () => false }) }))
vi.mock('../lib/useAlumni', () => ({
  useAlumContact: () => ({ contact: null, loading: false, denied: false }),
  useAlumComments: () => ({ comments: [], loading: false }),
  useAlumCalls: () => ({ calls: [], loading: false }),
  postAlumComment: vi.fn(),
  deleteAlumComment: vi.fn(),
  logAlumCall: vi.fn(),
  setAlumDoNotContact: vi.fn(),
  setAlumManualPcs: vi.fn(),
}))

import AlumProfilePanel from '../pages/alum/AlumProfilePanel'

afterEach(() => {
  cleanup()
  document.body.style.overflow = ''
  document.documentElement.style.overflow = ''
})

const props = {
  alumniId: 'alum-1',
  alum: { id: 'alum-1', name: 'Test Alum' },
  onClose: vi.fn(),
  canSeeContacts: false,
  pcById: {},
  ownerOf: () => [],
  cohorts: [],
  pcs: [],
}

describe('AlumProfilePanel scroll locking', () => {
  it('locks background scrolling while the panel is open and restores prior styles on close', () => {
    document.body.style.overflow = 'auto'
    document.documentElement.style.overflow = 'scroll'

    const { unmount } = render(<AlumProfilePanel {...props} />)

    expect(document.body.style.overflow).toBe('hidden')
    expect(document.documentElement.style.overflow).toBe('hidden')

    unmount()

    expect(document.body.style.overflow).toBe('auto')
    expect(document.documentElement.style.overflow).toBe('scroll')
  })

  it('does not lock scrolling when the profile is unavailable', () => {
    render(<AlumProfilePanel {...props} alum={null} />)

    expect(document.body.style.overflow).toBe('')
    expect(document.documentElement.style.overflow).toBe('')
  })
})
