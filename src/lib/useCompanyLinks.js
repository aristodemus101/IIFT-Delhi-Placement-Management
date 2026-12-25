import { useMemo } from 'react'
import { useOutreachContacts } from './useOutreach'
import { useAlumniDirectory } from './useAlumni'
import { buildCompanyIndex } from './companyMatch'

/**
 * Cross-source company index: intel × outreach contacts × alumni.
 *
 * WHY A HOOK AND NOT A SELECTOR: the two data sources behind it are expensive
 * (3.4k contacts, 22k alumni), so the caller controls whether they load at all
 * via `enabled`. A TPO who merely opens Intel must not trigger ~31k reads —
 * the Intel drawer passes `enabled` only while the Contacts or Alumni tab is
 * actually showing.
 *
 * WHY THE QUERY IS NOT A DEPENDENCY: the index is built once per data load and
 * then queried with `lookupCompany(index, query)` by the consumer. Putting the
 * query in here would rebuild a 10k-entry Map on every keystroke. The split is
 * the whole performance design — build is O(n), lookup is O(distinct names).
 *
 * @param enabled       load the contact + alumni sources
 * @param intelRecords  intel records the page already has in memory
 * @returns { index, loading }
 */
export function useCompanyLinks({ enabled = false, intelRecords = [] } = {}) {
  const { contacts, loading: contactsLoading } = useOutreachContacts({ enabled })
  const { alumni, loading: alumniLoading } = useAlumniDirectory({ enabled })

  // Keyed on the three ARRAY IDENTITIES, not their lengths or contents.
  // Lengths collide (an edit that renames a company keeps the count), and
  // hashing contents costs more than the rebuild it would avoid. Each source
  // hands back a stable array reference between loads, so identity is both
  // correct and cheap.
  const index = useMemo(() => {
    if (!enabled) return null
    return buildCompanyIndex({
      intel: (intelRecords || []).map(r => ({ name: r.recruiterName, ref: r })),
      contacts: (contacts || []).map(c => ({ name: c.company || c.organizationName, ref: c })),
      alumni: (alumni || []).map(a => ({ name: a.company, ref: a })),
    })
  }, [enabled, intelRecords, contacts, alumni])

  return { index, loading: enabled && (contactsLoading || alumniLoading) }
}
