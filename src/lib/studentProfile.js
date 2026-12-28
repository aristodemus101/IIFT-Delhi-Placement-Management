// Pure helpers for the Roster "Quick Profile" lookup card.
// Extracts the fixed set of profile fields from a student doc — no DOM/React.

import { getVal } from './columns'
import { parseCohortId, cohortYear } from './batch'

const PROGRAMME_LABEL = { IB: 'MBA (IB)', BA: 'MBA (BA)' }

function clean(v) {
  const s = String(v ?? '').trim()
  if (!s) return ''
  const low = s.toLowerCase()
  if (['na', 'n/a', 'nil', 'none', '-', '--', '0', 'null', 'undefined'].includes(low)) return ''
  return s
}

// Returns a flat, display-ready profile object for one student.
export function buildStudentProfile(student) {
  const cohort = student?.cohort || ''
  const { programme } = parseCohortId(cohort)
  const gradYear = cohortYear(cohort) || ''

  const summerCompany = (student?._placed_summer && student?._placement_summer?.company) || ''
  const finalCompany  = (student?._placed_final  && student?._placement_final?.company)  || ''

  // UG degree + college as one display string (e.g. "B.Com · Shri Ram College").
  const ugDegree  = clean(getVal(student, 'ug'))
  const ugCollege = clean(getVal(student, 'ug_college'))
  const ugDegreeCollege = [ugDegree, ugCollege].filter(Boolean).join(' · ')

  // Stream / board / university, for the "what did they actually study" line.
  // UG stream prefers the specialisation (e.g. "Mechanical") and falls back to
  // the broader field of study (e.g. "Engineering") — the sheet fills one or
  // the other depending on the cohort.
  const ugUni    = clean(getVal(student, 'ug_uni'))
  const ugStream = clean(getVal(student, 'ug_spec')) || clean(getVal(student, 'ug_field'))
  const x12Stream = clean(getVal(student, 'x12stream'))
  const x12Board  = clean(getVal(student, 'x12board'))
  const x10Board  = clean(getVal(student, 'x10board'))

  // Joined for display: "Science · CBSE". Either half may be missing.
  const x12StreamBoard = [x12Stream, x12Board].filter(Boolean).join(' · ')
  const ugStreamUni    = [ugStream, ugUni].filter(Boolean).join(' · ')

  return {
    name:          clean(getVal(student, 'name')),
    roll:          clean(getVal(student, 'roll')),
    officialEmail: clean(getVal(student, 'official_email')),
    personalEmail: clean(getVal(student, 'email')),
    mobile:        clean(getVal(student, 'mobile')),
    course:        PROGRAMME_LABEL[programme] || (programme ? `MBA (${programme})` : ''),
    gradYear:      gradYear ? String(gradYear) : '',
    dob:           clean(getVal(student, 'dob')),
    father:        clean(getVal(student, 'father')),
    mother:        clean(getVal(student, 'mother')),
    address:       clean(getVal(student, 'address')),
    sipCompany:    clean(summerCompany),
    finalCompany:  clean(finalCompany),
    x10:           clean(getVal(student, 'x10pct')),
    x12:           clean(getVal(student, 'x12pct')),
    ug:            clean(getVal(student, 'ugpct')),
    ugDegree,
    ugCollege,
    ugDegreeCollege,
    ugUni,
    ugStream,
    ugStreamUni,
    x12Stream,
    x12Board,
    x12StreamBoard,
    x10Board,
    // BD27 academic + SIP-project fields. These always appear on the card, with
    // an "NA" fallback when the student has no value (per request).
    major:         clean(getVal(student, 'major')) || 'NA',
    minor:         clean(getVal(student, 'minor')) || 'NA',
    sipProject:    clean(getVal(student, 'sip_project')) || 'NA',
    workEx:        clean(getVal(student, 'wx')),
    recentCompany: clean(getVal(student, 'c1_name')),
  }
}

// Clean, labelled, copy-ready text block — only non-empty fields included.
export function profileToText(p, { institute = 'IIFT Delhi' } = {}) {
  const lines = []
  if (p.name) lines.push(p.name + (p.roll ? ` (${p.roll})` : ''))
  const sub = [p.course, p.gradYear && `Class of ${p.gradYear}`].filter(Boolean).join(' · ')
  if (sub) lines.push(sub)
  lines.push('') // blank separator

  const field = (label, val) => { if (val) lines.push(`${label}: ${val}`) }
  field('Official Email', p.officialEmail)
  field('Personal Email', p.personalEmail)
  field('Contact', p.mobile)
  field('Date of Birth', p.dob)
  field('Father', p.father)
  field('Mother', p.mother)
  field('Permanent Address', p.address)
  field('Class X', p.x10 ? `${p.x10}%` : '')
  field('Class X Board', p.x10Board)
  field('Class XII', p.x12 ? `${p.x12}%` : '')
  field('Class XII Stream & Board', p.x12StreamBoard)
  field('UG Degree', p.ugDegreeCollege)
  field('UG Stream & University', p.ugStreamUni)
  field('UG Score', p.ug ? `${p.ug}%` : '')
  field('Major', p.major)
  field('Minor', p.minor)
  field('Work Experience', p.workEx ? `${p.workEx} months` : '')
  field('SIP Project', p.sipProject)
  field('Most Recent Company', p.recentCompany)
  field('SIP Company', p.sipCompany)
  field('Final Company', p.finalCompany)

  return `${institute} — Candidate Profile\n\n${lines.join('\n')}`.trim()
}
