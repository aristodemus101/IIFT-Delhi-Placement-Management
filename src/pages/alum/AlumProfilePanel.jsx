import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  X, Phone, Mail, Linkedin, Copy, Check, PhoneOff, Lock, Send, Trash2,
} from 'lucide-react'
import { Badge, Btn, Spinner } from '../../components/UI'
import { Chip } from '../../components/AlumUI'
import { useAuth } from '../../lib/AuthContext'
import { usePermissions } from '../../lib/usePermissions'
import {
  useAlumContact, useAlumComments, useAlumCalls,
  postAlumComment, deleteAlumComment, logAlumCall,
  setAlumDoNotContact, setAlumManualPcs,
} from '../../lib/useAlumni'
import {
  initialsOf, CALL_STATUSES, CALL_STATUS_COLOR, resolveAssignment,
} from '../../lib/alumni'

/**
 * The alum profile, as a side panel over the list.
 *
 * It is a panel rather than a route so the list keeps its page, filters, sort
 * and scroll position — losing those on every profile open is the single most
 * irritating thing a directory can do.
 *
 * Career history, call history and contact details load WHEN THIS OPENS, never
 * with the list: contacts in particular are a subcollection that rules gate
 * separately, so fetching them per-row would be both slow and a leak.
 */
export default function AlumProfilePanel({
  alumniId, alum, onClose, canSeeContacts, pcById, ownerOf, cohorts, pcs, onToast,
}) {
  const { user } = useAuth()
  const { canDo } = usePermissions()
  const canComment = canDo('alumComment')
  const canCalls = canDo('alumCalls')
  const canDnc = canDo('alumDnc')
  const canAssign = canDo('alumAssign')

  const { contact, loading: contactLoading, denied } = useAlumContact(alumniId, { enabled: canSeeContacts })
  const { comments, loading: commentsLoading } = useAlumComments(alumniId)
  const { calls, loading: callsLoading } = useAlumCalls(alumniId)

  const [draft, setDraft] = useState('')
  const [callStatus, setCallStatus] = useState('')
  const [callNote, setCallNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(null)
  const panelRef = useRef(null)
  const closeRef = useRef(null)

  const dirty = draft.trim().length > 0 || callNote.trim().length > 0

  useEffect(() => {
    if (!alum) return undefined

    const bodyOverflow = document.body.style.overflow
    const rootOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'

    return () => {
      document.body.style.overflow = bodyOverflow
      document.documentElement.style.overflow = rootOverflow
    }
  }, [alum])

  const tryClose = useCallback(() => {
    // Never silently discard typing. A confirm here is warranted because the
    // text cannot be recovered afterwards.
    if (dirty && !window.confirm('Discard what you have typed?')) return
    onClose()
  }, [dirty, onClose])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); tryClose() } }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tryClose])

  // Move focus into the panel so keyboard and screen-reader users land here,
  // not back at the top of the list behind it.
  useEffect(() => { closeRef.current?.focus() }, [alumniId])

  if (!alum) return null

  const owners = ownerOf(alum)
  const assignment = resolveAssignment(alum, {
    manualPcIds: alum.manualPcIds,
    cohorts,
    cohortAssignments: {},
  })
  const cohortLabel = cohorts.find((c) => c.id === assignment.cohortId)?.label

  const copy = (key, text) => {
    navigator.clipboard?.writeText(text).then(() => {
      setCopied(key)
      setTimeout(() => setCopied(null), 1400)
    }).catch(() => {})
  }

  const onPost = async () => {
    if (!draft.trim()) return
    setBusy(true)
    try {
      await postAlumComment(alumniId, draft)
      setDraft('')
      onToast?.('Note added')
    } catch (e) {
      onToast?.(e?.message || 'Could not add the note')
    } finally { setBusy(false) }
  }

  const onLogCall = async () => {
    if (!callStatus) return
    setBusy(true)
    try {
      await logAlumCall(alumniId, { status: callStatus, note: callNote })
      setCallStatus(''); setCallNote('')
      onToast?.('Call logged')
    } catch (e) {
      onToast?.(e?.message || 'Could not log the call')
    } finally { setBusy(false) }
  }

  const onToggleDnc = async () => {
    const was = !!alum.doNotContact
    setBusy(true)
    try {
      await setAlumDoNotContact(alumniId, !was)
      onToast?.(
        was ? 'Do-not-contact cleared' : 'Marked do not contact',
        () => setAlumDoNotContact(alumniId, was),
      )
    } catch (e) {
      onToast?.(e?.message || 'Could not update')
    } finally { setBusy(false) }
  }

  const onTogglePc = async (pcId) => {
    const current = Array.isArray(alum.manualPcIds) ? alum.manualPcIds : owners
    const next = current.includes(pcId) ? current.filter((p) => p !== pcId) : [...current, pcId]
    setBusy(true)
    try {
      await setAlumManualPcs(alumniId, next)
      onToast?.(
        next.length ? `Assigned to ${next.length} PC${next.length === 1 ? '' : 's'}` : 'Assignment cleared',
        () => setAlumManualPcs(alumniId, current),
      )
    } catch (e) {
      onToast?.(e?.message || 'Could not reassign')
    } finally { setBusy(false) }
  }

  return (
    <>
      <div
        onClick={tryClose}
        style={{
          position: 'fixed', inset: 0, zIndex: 180,
          background: 'rgba(15,23,42,.38)', animation: 'alumFade .15s ease-out',
        }}
      />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={`Profile of ${alum.name}`}
        style={{
          position: 'fixed', top: 0, right: 0, bottom: 0, zIndex: 190,
          width: 'min(480px, 100vw)', display: 'flex', flexDirection: 'column',
          background: 'var(--surface)', borderLeft: '1px solid var(--border)',
          boxShadow: '-12px 0 36px rgba(0,0,0,.14)', overflow: 'hidden',
          animation: 'alumSlide .2s cubic-bezier(.22,1,.36,1)',
        }}
      >
        <style>{`
          @keyframes alumFade { from { opacity: 0 } to { opacity: 1 } }
          @keyframes alumSlide { from { transform: translateX(14px); opacity: .6 } to { transform: none; opacity: 1 } }
          @media (prefers-reduced-motion: reduce) {
            [role="dialog"], [role="dialog"] + * { animation: none !important }
          }
        `}</style>

        {/* Header */}
        <header style={{
          display: 'flex', alignItems: 'flex-start', gap: 12, padding: '16px 18px',
          borderBottom: '1px solid var(--border)',
          background: alum.doNotContact ? 'var(--red-bg)' : 'var(--surface2)',
        }}>
          <span aria-hidden="true" style={{
            flexShrink: 0, width: 40, height: 40, borderRadius: 999,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            background: 'var(--accent-bg)', color: 'var(--accent-text)',
            fontSize: 13, fontWeight: 'var(--weight-bold)',
          }}>
            {initialsOf(alum.name)}
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h2 style={{
              margin: 0, fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-bold)',
              color: 'var(--text)', lineHeight: 'var(--leading-tight)',
            }}>
              {alum.name}
            </h2>
            <p style={{ margin: '3px 0 0', fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
              {[alum.batch ? `Batch ${alum.batch}` : 'Batch unknown', alum.program, alum.campus]
                .filter(Boolean).join(' · ')}
            </p>
            {alum.company || alum.role ? (
              <p style={{ margin: '2px 0 0', fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
                {[alum.role, alum.company].filter(Boolean).join(' at ')}
                {alum.location ? ` · ${alum.location}` : ''}
              </p>
            ) : null}
            <div style={{ display: 'flex', gap: 5, marginTop: 7, flexWrap: 'wrap' }}>
              {alum.doNotContact ? <Badge color="red">Do not contact</Badge> : null}
              {alum.oldRecord ? <Badge color="gray">Old record</Badge> : null}
              {alum.callStatus ? <Badge color={CALL_STATUS_COLOR[alum.callStatus] || 'gray'}>{alum.callStatus}</Badge> : null}
            </div>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={tryClose}
            aria-label="Close profile"
            style={{
              flexShrink: 0, display: 'flex', padding: 5, borderRadius: 6,
              border: '1px solid var(--border)', background: 'var(--surface)',
              color: 'var(--text-2)', cursor: 'pointer',
            }}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </header>

        <div style={{
          flex: 1, minHeight: 0, overflow: 'auto', overscrollBehavior: 'contain',
          padding: '14px 18px', display: 'flex', flexDirection: 'column', gap: 18,
        }}>
          {/* Assignment */}
          <Section title="PC assignment">
            {owners.length ? (
              <p style={{ margin: '0 0 8px', fontSize: 'var(--text-sm)', color: 'var(--text-2)' }}>
                {assignment.via === 'manual'
                  ? 'Assigned directly'
                  : cohortLabel ? `Via the ${cohortLabel} cohort` : 'Via a cohort rule'}
              </p>
            ) : (
              <p style={{ margin: '0 0 8px', fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
                Not assigned to anyone yet.
              </p>
            )}
            {canAssign ? (
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {pcs.map((p) => (
                  <Chip
                    key={p.id}
                    active={owners.includes(p.id)}
                    onClick={() => onTogglePc(p.id)}
                    title={`${p.name} · ${p.groupId}`}
                  >
                    {p.name.split(' ')[0]}
                  </Chip>
                ))}
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                {owners.map((id) => <Badge key={id} color="gray">{pcById[id]?.name || id}</Badge>)}
              </div>
            )}
            {canDnc ? (
              <div style={{ marginTop: 10 }}>
                <Btn
                  size="sm"
                  variant={alum.doNotContact ? 'danger' : 'ghost'}
                  onClick={onToggleDnc}
                  disabled={busy}
                >
                  <PhoneOff size={12} /> {alum.doNotContact ? 'Clear do-not-contact' : 'Mark do not contact'}
                </Btn>
              </div>
            ) : null}
          </Section>

          {/* Contact */}
          <Section title="Contact">
            {!canSeeContacts || denied ? (
              <p style={{
                display: 'flex', alignItems: 'center', gap: 7, margin: 0,
                fontSize: 'var(--text-sm)', color: 'var(--text-3)',
              }}>
                <Lock size={13} aria-hidden="true" />
                Contact details are restricted to the placement committee.
              </p>
            ) : contactLoading ? (
              <Spinner />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                {(contact?.phone || []).map((p) => (
                  <ContactRow key={p} Icon={Phone} value={p} href={`tel:${p}`}
                    copied={copied === `p${p}`} onCopy={() => copy(`p${p}`, p)} />
                ))}
                {(contact?.email || []).map((e) => (
                  <ContactRow key={e} Icon={Mail} value={e} href={`mailto:${e}`}
                    copied={copied === `e${e}`} onCopy={() => copy(`e${e}`, e)} />
                ))}
                {alum.linkedin ? (
                  <a
                    href={alum.linkedin}
                    target="_blank"
                    rel="noreferrer noopener"
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: 7,
                      fontSize: 'var(--text-md)', color: 'var(--accent)', textDecoration: 'none',
                    }}
                  >
                    <Linkedin size={13} aria-hidden="true" /> Open LinkedIn profile
                  </a>
                ) : null}
                {!(contact?.phone || []).length && !(contact?.email || []).length && !alum.linkedin ? (
                  <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
                    No contact details on record.
                  </p>
                ) : null}
              </div>
            )}
          </Section>

          {/* Calls */}
          <Section title={`Calling history${calls.length ? ` · ${calls.length}` : ''}`}>
            {canCalls ? (
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                <select
                  value={callStatus}
                  onChange={(e) => setCallStatus(e.target.value)}
                  aria-label="Call outcome"
                  style={{
                    padding: '6px 8px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
                    border: '1px solid var(--border)', borderRadius: 'var(--radius)',
                    background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
                  }}
                >
                  <option value="">Log outcome…</option>
                  {CALL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
                <input
                  value={callNote}
                  onChange={(e) => setCallNote(e.target.value)}
                  placeholder="Note (optional)"
                  aria-label="Call note"
                  style={{
                    flex: '1 1 150px', padding: '6px 8px', fontSize: 'var(--text-sm)',
                    fontFamily: 'inherit', border: '1px solid var(--border)',
                    borderRadius: 'var(--radius)', background: 'var(--surface)',
                    color: 'var(--text)', outline: 'none',
                  }}
                />
                <Btn size="sm" onClick={onLogCall} disabled={!callStatus || busy}>Log</Btn>
              </div>
            ) : null}
            {callsLoading ? <Spinner /> : calls.length === 0 ? (
              <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>No calls logged yet.</p>
            ) : (
              <ol style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 9 }}>
                {calls.map((c) => (
                  <li key={c.id} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Badge color={CALL_STATUS_COLOR[c.status] || 'gray'}>{c.status}</Badge>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>
                        {c.loggedByName || 'Unknown'} · {timeAgo(c.loggedAt)}
                      </span>
                    </span>
                    {c.note ? (
                      <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', lineHeight: 'var(--leading-normal)' }}>
                        {c.note}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {/* Notes */}
          <Section title={`Team notes${comments.length ? ` · ${comments.length}` : ''}`}>
            {commentsLoading ? <Spinner /> : comments.length === 0 ? (
              <p style={{ margin: '0 0 10px', fontSize: 'var(--text-sm)', color: 'var(--text-3)' }}>
                No notes yet. Anything you add here is visible to the whole committee.
              </p>
            ) : (
              <ol style={{ margin: '0 0 10px', padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 10 }}>
                {comments.map((c) => (
                  <li key={c.id} style={{
                    padding: '8px 10px', background: 'var(--surface2)',
                    border: '1px solid var(--border)', borderRadius: 'var(--radius)',
                  }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3 }}>
                      <strong style={{ fontSize: 'var(--text-xs)', color: 'var(--text)' }}>
                        {c.authorName || 'Unknown'}
                      </strong>
                      <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-3)' }}>{timeAgo(c.createdAt)}</span>
                      {c.author === user?.uid ? (
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm('Delete this note?')) deleteAlumComment(alumniId, c.id)
                          }}
                          aria-label="Delete note"
                          style={{
                            marginLeft: 'auto', display: 'flex', padding: 2, border: 'none',
                            background: 'transparent', color: 'var(--text-3)', cursor: 'pointer',
                          }}
                        >
                          <Trash2 size={11} aria-hidden="true" />
                        </button>
                      ) : null}
                    </span>
                    <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-2)', lineHeight: 'var(--leading-normal)', whiteSpace: 'pre-wrap' }}>
                      {c.body}
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {canComment ? (
              <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); onPost() }
                  }}
                  rows={2}
                  placeholder="Add a note for the team…  (Cmd/Ctrl+Enter to post)"
                  aria-label="Add a note"
                  style={{
                    flex: 1, padding: '7px 9px', fontSize: 'var(--text-sm)', fontFamily: 'inherit',
                    border: '1px solid var(--border)', borderRadius: 'var(--radius)',
                    background: 'var(--surface)', color: 'var(--text)', outline: 'none',
                    resize: 'vertical', lineHeight: 'var(--leading-normal)',
                  }}
                />
                <Btn size="sm" onClick={onPost} disabled={!draft.trim() || busy}>
                  <Send size={12} /> Post
                </Btn>
              </div>
            ) : null}
          </Section>
        </div>
      </aside>
    </>
  )
}

function Section({ title, children }) {
  return (
    <section>
      <h3 style={{
        margin: '0 0 8px', fontSize: 10.5, fontWeight: 'var(--weight-bold)',
        letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--text-3)',
      }}>
        {title}
      </h3>
      {children}
    </section>
  )
}

function ContactRow({ Icon, value, href, copied, onCopy }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
      <Icon size={13} aria-hidden="true" style={{ color: 'var(--text-3)', flexShrink: 0 }} />
      <a
        href={href}
        style={{
          flex: 1, fontSize: 'var(--text-md)', color: 'var(--text)',
          textDecoration: 'none', fontVariantNumeric: 'tabular-nums',
          overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
        }}
      >
        {value}
      </a>
      <button
        type="button"
        onClick={onCopy}
        aria-label={`Copy ${value}`}
        style={{
          flexShrink: 0, display: 'flex', alignItems: 'center', gap: 4,
          padding: '3px 7px', fontSize: 'var(--text-xs)', fontFamily: 'inherit',
          border: '1px solid var(--border)', borderRadius: 4,
          background: 'var(--surface)',
          color: copied ? 'var(--green-text)' : 'var(--text-2)',
          cursor: 'pointer',
        }}
      >
        {copied ? <><Check size={10} aria-hidden="true" /> Copied</> : <Copy size={10} aria-hidden="true" />}
      </button>
    </div>
  )
}

function timeAgo(ts) {
  const ms = ts?.toMillis?.() ?? (ts ? new Date(ts).getTime() : 0)
  if (!ms) return 'just now'
  const diff = Date.now() - ms
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}d ago`
  return new Date(ms).toISOString().slice(0, 10)
}
