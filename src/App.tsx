import React, { useState, useEffect } from 'react'
import { Header } from './components/Header'
import { SettingsModal } from './components/SettingsModal'
import { ClustersViz } from './components/ClustersViz'
import { PipelineRunner } from './components/PipelineRunner'
import { RunsMonitor } from './components/RunsMonitor'
import { OfferPage } from './components/OfferPage'
import { SegmentsView } from './components/SegmentsView'
import { SegmentPage } from './components/SegmentPage'
import { MovementView } from './components/MovementView'
import { CapacityReport } from './components/CapacityReport'
import { PricingView } from './components/PricingView'
import { ProgramPage } from './components/ProgramPage'
import { ProgramEdit } from './components/ProgramEdit'
import { api } from './api/client'
import { href, navigate, useRoute } from './router'

const openOffer = (offerId: string) => navigate(href(['offers', offerId]))

export const App: React.FC = () => {
  const { path } = useRoute()
  const [place = 'segments', id, sub] = path
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [isConnected, setIsConnected] = useState<boolean | null>(null)
  const [isChecking, setIsChecking] = useState(false)

  const checkConnection = async () => {
    setIsChecking(true)
    try {
      await api.listClusters()
      setIsConnected(true)
    } catch (err) {
      console.error('API connection check failed:', err)
      setIsConnected(false)
    } finally {
      setIsChecking(false)
    }
  }

  useEffect(() => {
    checkConnection()
  }, [])

  const page = () => {
    if (place === 'offers' && id) return <OfferPage key={id} offerId={id} />
    if (place === 'movement') return <MovementView tab={id === 'past' ? 'past' : 'upcoming'} />
    if (place === 'pricing' && id === 'new') return <ProgramEdit key="new" programId={null} />
    if (place === 'pricing' && id && /^\d+$/.test(id) && sub === 'edit') return <ProgramEdit key={id} programId={Number(id)} />
    if (place === 'pricing' && id && /^\d+$/.test(id)) return <ProgramPage key={id} programId={Number(id)} />
    if (place === 'pricing') return <PricingView />
    if (place === 'system' && id === 'capacity') return <CapacityReport />
    if (place === 'system') {
      return (
        <div className="space-y-10">
          <RunsMonitor />
          <PipelineRunner onNavigateToRuns={() => navigate(href(['system']))} />
          <ClustersViz onOpenOfferAssignments={openOffer} />
        </div>
      )
    }
    if (place === 'segments' && id && /^\d+$/.test(id)) return <SegmentPage key={id} segmentId={Number(id)} />
    return <SegmentsView />
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col selection:bg-purple-500/30 overflow-x-hidden w-full">
      <Header
        place={place}
        onOpenSettings={() => setSettingsOpen(true)}
        isConnected={isConnected}
        isChecking={isChecking}
        onRefreshStatus={checkConnection}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8">{page()}</main>

      <SettingsModal isOpen={settingsOpen} onClose={() => setSettingsOpen(false)} onSaved={checkConnection} />
    </div>
  )
}

export default App
