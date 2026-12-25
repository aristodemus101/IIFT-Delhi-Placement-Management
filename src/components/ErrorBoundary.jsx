import React from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'

/**
 * Catches a render error anywhere below it and shows something useful.
 *
 * Without this, any thrown error in a page component unmounts the whole React
 * tree and leaves a blank white page — no message, no way back, and nothing in
 * the UI to tell the user whether it was them, the network, or a bug. For a
 * tool the placement committee uses during live recruitment, a white screen
 * during an import is indistinguishable from the app being down.
 *
 * Must be a class: there is no hook equivalent of componentDidCatch.
 *
 * Note what this does NOT catch, so nobody assumes more cover than exists:
 * errors inside event handlers, in async callbacks, and in server-side
 * rendering. Those still need their own try/catch — this is the net for
 * render-time failures only.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    // Console is the only sink today. When error tracking is added this is the
    // single place that needs to call it.
    console.error('Render error caught by ErrorBoundary:', error, info?.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div
        role="alert"
        style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          justifyContent: 'center', gap: 14, padding: '64px 24px',
          minHeight: 320, textAlign: 'center',
        }}
      >
        <AlertTriangle size={28} aria-hidden="true" style={{ color: 'var(--amber-text)' }} />
        <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--weight-bold)', color: 'var(--text)' }}>
          Something broke on this page
        </div>
        <p style={{
          margin: 0, maxWidth: 440, fontSize: 'var(--text-md)',
          color: 'var(--text-2)', lineHeight: 1.6,
        }}>
          Your data is safe — this is a display problem, not a lost record.
          Reloading usually clears it. If it keeps happening, send the page
          address and what you were doing to the tech team.
        </p>

        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6,
            padding: '8px 14px', borderRadius: 'var(--radius)',
            border: '1px solid var(--border)', background: 'var(--surface)',
            color: 'var(--text)', cursor: 'pointer',
            fontFamily: 'inherit', fontSize: 'var(--text-md)',
            fontWeight: 'var(--weight-medium)',
          }}
        >
          <RotateCw size={14} aria-hidden="true" />
          Reload the page
        </button>

        {/* The message itself, for whoever reports it. Collapsed so it does
            not frighten anyone, present so a bug report can be specific. */}
        <details style={{ marginTop: 4, maxWidth: 560, width: '100%' }}>
          <summary style={{
            cursor: 'pointer', fontSize: 'var(--text-sm)',
            color: 'var(--text-3)', textAlign: 'center',
          }}>
            Technical detail
          </summary>
          <pre style={{
            margin: '8px 0 0', padding: 10, textAlign: 'left',
            background: 'var(--surface2)', border: '1px solid var(--border)',
            borderRadius: 'var(--radius)', fontSize: 'var(--text-xs)',
            color: 'var(--text-2)', whiteSpace: 'pre-wrap', wordBreak: 'break-word',
          }}>
            {String(error?.message || error)}
          </pre>
        </details>
      </div>
    )
  }
}
