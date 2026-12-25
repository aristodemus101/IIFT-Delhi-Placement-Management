import React from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { Compass } from 'lucide-react'
import { PageHeader } from '../components/UI'

/**
 * Catch-all route. Without one, a mistyped or stale URL rendered an empty
 * <Outlet /> — a blank page inside the app shell, with the nav still there and
 * no indication anything was wrong. A stale bookmark to a renamed page looked
 * identical to a broken app.
 */
export default function NotFoundPage() {
  const navigate = useNavigate()
  const { pathname } = useLocation()

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader title="Page not found" />
      <div
        style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          gap: 12, padding: '48px 24px', textAlign: 'center',
        }}
      >
        <Compass size={28} aria-hidden="true" style={{ color: 'var(--text-3)' }} />
        <div style={{ fontSize: 'var(--text-xl)', fontWeight: 'var(--weight-bold)', color: 'var(--text)' }}>
          There is no page here
        </div>
        <p style={{ margin: 0, maxWidth: 420, fontSize: 'var(--text-md)', color: 'var(--text-2)', lineHeight: 1.6 }}>
          {/* Show the path: most of these are a typo or an old bookmark, and
              seeing the address is usually enough to explain it. */}
          Nothing is served at <code style={{
            background: 'var(--surface2)', border: '1px solid var(--border)',
            borderRadius: 4, padding: '1px 5px', fontSize: 'var(--text-sm)',
          }}>{pathname}</code>. It may have been renamed, or the link may be out of date.
        </p>
        <button
          type="button"
          onClick={() => navigate('/')}
          style={{
            marginTop: 4, padding: '8px 14px', borderRadius: 'var(--radius)',
            border: '1px solid var(--border)', background: 'var(--surface)',
            color: 'var(--text)', cursor: 'pointer', fontFamily: 'inherit',
            fontSize: 'var(--text-md)', fontWeight: 'var(--weight-medium)',
          }}
        >
          Go to the dashboard
        </button>
      </div>
    </div>
  )
}
