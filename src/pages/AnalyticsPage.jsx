import React, { useState } from 'react'
import { PageHeader, TabBar } from '../components/UI'
import { useAuth } from '../lib/AuthContext'
import { usePermissions } from '../lib/usePermissions'
import TpoAnalytics from './analytics/TpoAnalytics'
import PlacementTrends from './analytics/PlacementTrends'
import ApolloUsage from './analytics/ApolloUsage'

export default function AnalyticsPage() {
  const { isFacultyCoordinator } = useAuth()
  const { canDo } = usePermissions()
  // Faculty coordinators only see TPO Performance — single source for both
  // the tab list and the render guard below, so they can't drift apart.
  const canSeeTrends = !isFacultyCoordinator
  // Apollo usage shows per-colleague credit spend, so it is scoped to whoever
  // can actually spend those credits (outreach.enrich) rather than a hardcoded
  // role list — this keeps it in step with Team Access grants and the officer
  // roles automatically.
  const canSeeApollo = canDo('enrichContacts')
  const [activeTab, setActiveTab] = useState('tpo')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      <PageHeader
        title="Analytics"
        subtitle={
          activeTab === 'trends' ? 'Placement Trends'
          : activeTab === 'apollo' ? 'Apollo Usage'
          : 'TPO Performance'
        }
      />

      <TabBar
        tabs={[
          { key: 'tpo', label: 'TPO Performance' },
          canSeeTrends && { key: 'trends', label: 'Placement Trends' },
          canSeeApollo && { key: 'apollo', label: 'Apollo Usage' },
        ].filter(Boolean)}
        active={activeTab}
        onChange={setActiveTab}
      />

      {activeTab === 'tpo' && <TpoAnalytics />}
      {activeTab === 'trends' && canSeeTrends && (
        <div style={{ flex: 1, overflow: 'auto' }}>
          <PlacementTrends />
        </div>
      )}
      {activeTab === 'apollo' && canSeeApollo && <ApolloUsage />}
    </div>
  )
}
