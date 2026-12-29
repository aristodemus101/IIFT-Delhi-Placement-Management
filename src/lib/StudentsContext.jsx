import React, { createContext, useContext } from 'react'
import { useStudents } from './useStudents'

const StudentsContext = createContext(null)

/**
 * Single Firestore listener for /students, shared by every page.
 *
 * `enabled` exists for cost: this provider sits at the router root, so without
 * a gate every page load — About, Approvals, Alum Base, Outreach, TPO — paid
 * for all 492 student documents even though only some pages read rows.
 * Opening /about cost the same as opening the Roster.
 *
 * The flag is passed in rather than derived from the route here, so the
 * provider stays independent of the router and testable on its own.
 * Default true: a caller that forgets the flag gets the old, correct-but-
 * expensive behaviour, never silently missing data.
 */
export function StudentsProvider({ children, enabled = true }) {
  const value = useStudents({ enabled })
  return <StudentsContext.Provider value={value}>{children}</StudentsContext.Provider>
}

export function useStudentsContext() {
  const ctx = useContext(StudentsContext)
  if (!ctx) throw new Error('useStudentsContext must be used inside StudentsProvider')
  return ctx
}
