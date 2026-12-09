import React, { useState, useEffect } from 'react'
import { Header } from './components/Header'
import { SettingsModal } from './components/SettingsModal'
import { ThemeProvider } from './components/theme-provider'
import { TooltipProvider } from './components/ui/tooltip'
import { OfferPage } from './components/OfferPage'
import { SegmentsView } from './components/SegmentsView'
import { SegmentPage } from './components/SegmentPage'
import { MovementView } from './components/MovementView'
import { PricingView } from './components/PricingView'
import { ProgramPage } from './components/ProgramPage'
import { ProgramEdit } from './components/ProgramEdit'
import { SystemView } from './components/SystemView'
import { GroupingReview } from './components/GroupingReview'
import { ProductRequestsView } from './components/ProductRequestsView'
import { ProductRequestCreateView } from './components/ProductRequestCreateView'
import { ProductRequestDetailView } from './components/ProductRequestDetailView'
import { api } from './api/client'
import { useRoute } from './router'
import { extractInitialProductId } from './utils/productRequests'

export const App: React.FC = () => {
  const { path, query } = useRoute()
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
    if (place === 'movement') return <MovementView />
    if (place === 'pricing' && id === 'new') return <ProgramEdit key="new" programId={null} />
    if (place === 'pricing' && id && /^\d+$/.test(id) && sub === 'edit') return <ProgramEdit key={id} programId={Number(id)} />
    if (place === 'pricing' && id && /^\d+$/.test(id)) return <ProgramPage key={id} programId={Number(id)} />
    if (place === 'pricing') return <PricingView />
    if (place === 'requests' && id === 'new') {
      const createKey = query.fromRequest ? `from-${query.fromRequest}` : extractInitialProductId(query) || 'blank'
      return <ProductRequestCreateView key={createKey} />
    }
    if (place === 'requests' && id && /^\d+$/.test(id)) return <ProductRequestDetailView key={id} requestId={Number(id)} />
    if (place === 'requests') return <ProductRequestsView />
    if (place === 'system' && id === 'logs') return <SystemView tab="logs" />
    if (place === 'system' && id === 'groupings' && sub && /^\d+$/.test(sub)) return <GroupingReview key={sub} groupingId={Number(sub)} />
    if (place === 'system') return <SystemView tab="overview" />
    if (place === 'segments' && id && /^\d+$/.test(id)) return <SegmentPage key={id} segmentId={Number(id)} />
    return <SegmentsView />
  }

  return (
    <ThemeProvider defaultTheme="dark" storageKey="vite-ui-theme">
      <TooltipProvider delayDuration={200}>
        <div className="min-h-screen bg-background text-foreground flex flex-col selection:bg-purple-500/30 overflow-x-clip w-full">
          <Header
            place={place}
            onOpenSettings={() => setSettingsOpen(true)}
            isConnected={isConnected}
            isChecking={isChecking}
            onRefreshStatus={checkConnection}
          />

          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8">{page()}</main>

          {/* Mounted per opening, so it reads the token auto-renew may have stored meanwhile. */}
          {settingsOpen && <SettingsModal isOpen isConnected={isConnected} onClose={() => setSettingsOpen(false)} onSaved={checkConnection} />}
        </div>
      </TooltipProvider>
    </ThemeProvider>
  )
}

export default App
