import React, { useState } from 'react'
import { AlertCircle, CheckCircle2, Eye, EyeOff, Globe, Key, RefreshCw, X } from 'lucide-react'
import { getStoredConfig, saveStoredConfig, apiFetch } from '../api/client'
import { Badge } from './ui'
import { Button } from './ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Input } from './ui/input'
import { Textarea } from './ui/textarea'

interface SettingsModalProps {
  isOpen: boolean
  isConnected?: boolean | null
  onClose: () => void
  onSaved: () => void
}

const IS_DEV = import.meta.env.DEV
const DEFAULT_DEV_TOKEN =
  'eyJ0eXAiOiJKV1QiLCJhbGciOiJFZERTQSIsImtpZCI6ImF1dGgta2V5LTIwMjYtMDUifQ.eyJpc3MiOiJodHRwOi8vbG9jYWxob3N0OjgwODEiLCJleHAiOjE3OTMzNTc5MTEsImlhdCI6MTc5MzM1MDcxMSwidWlkIjoxMX0._UTafhHcoQdqNl3UiIMTMUaXztDGjP09ShMmFVsfo7htkz4BveYaocC90uqXipg8pPkOiAaMTnvBX7SBqm9dBQ'

export const SettingsModal: React.FC<SettingsModalProps> = ({ isOpen, isConnected, onClose, onSaved }) => {
  const initial = getStoredConfig()
  const [config, setConfig] = useState(initial)
  const [showToken, setShowToken] = useState(false)
  const [showDevTools, setShowDevTools] = useState(false)
  const [testStatus, setTestStatus] = useState<{
    loading: boolean
    success?: boolean
    message?: string
    latency?: number
  }>({ loading: false })

  if (!isOpen) return null

  const dirty =
    config.baseUrl.trim() !== initial.baseUrl.trim() ||
    config.v1BaseUrl.trim() !== initial.v1BaseUrl.trim() ||
    config.token.trim() !== initial.token.trim()

  const handleTestConnection = async () => {
    setTestStatus({ loading: true })
    const start = performance.now()
    try {
      // Temporarily save to test
      saveStoredConfig(config)
      const res = await apiFetch<any[]>('/price-engine/clustering/clusters')
      const latency = Math.round(performance.now() - start)
      setTestStatus({
        loading: false,
        success: true,
        latency,
        message: `Successfully connected (${res.data.length} clusters found). Latency: ${latency}ms`,
      })
    } catch (err: any) {
      setTestStatus({
        loading: false,
        success: false,
        message: err?.message || 'Connection failed',
      })
    }
  }

  const handleSave = () => {
    saveStoredConfig(config)
    onSaved()
    onClose()
  }

  const handleResetToken = () => {
    setConfig((prev) => ({ ...prev, token: DEFAULT_DEV_TOKEN }))
  }

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent
        showCloseButton={false}
        className="flex flex-col gap-0 p-0 bg-card border border-border ring-0 sm:max-w-lg max-h-[85vh] overflow-hidden shadow-2xl"
      >
        <DialogHeader className="flex-row items-center justify-between gap-2 px-6 py-4 border-b border-border bg-background/50 shrink-0">
          <div className="flex items-center gap-2.5 flex-wrap min-w-0">
            <Globe className="w-4 h-4 text-muted-foreground shrink-0" />
            <DialogTitle className="text-base font-semibold text-foreground">API Connection Settings</DialogTitle>
            <DialogDescription className="sr-only">Configure API base URL and JWT bearer token for clustering endpoints.</DialogDescription>
            {isConnected === true && <Badge variant="neutral">Connected</Badge>}
            {isConnected === false && <Badge variant="destructive">Offline</Badge>}
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Close">
              <X className="w-4 h-4" />
            </Button>
          </DialogClose>
        </DialogHeader>

        {/* Form Body */}
        <div className="p-5 sm:p-6 flex flex-col gap-5 overflow-y-auto">
          {/* Base URL */}
          <div>
            <label htmlFor="settings-base-url" className="block text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
              API Base URL (v2.0)
            </label>
            <Input
              id="settings-base-url"
              type="text"
              value={config.baseUrl}
              onChange={(e) => setConfig({ ...config, baseUrl: e.target.value })}
              placeholder="http://localhost:2080/v2.0"
              className="h-9 px-3.5 font-mono text-xs"
            />
          </div>

          {/* Main Panel Base URL (v1.0) */}
          <div>
            <label htmlFor="settings-v1-base-url" className="block text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">
              Main Panel API URL (v1.0)
            </label>
            <Input
              id="settings-v1-base-url"
              type="text"
              value={config.v1BaseUrl}
              onChange={(e) => setConfig({ ...config, v1BaseUrl: e.target.value })}
              placeholder="http://localhost/v1.0"
              className="h-9 px-3.5 font-mono text-xs"
            />
          </div>

          {/* JWT Bearer Token */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label htmlFor="settings-token" className="block text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
                JWT Bearer Token
              </label>
              <button
                type="button"
                onClick={() => setShowToken((v) => !v)}
                aria-label={showToken ? 'Hide token' : 'Show token'}
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1"
              >
                {showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{showToken ? 'Hide' : 'Show'}</span>
              </button>
            </div>
            {showToken ? (
              <Textarea
                id="settings-token"
                rows={4}
                value={config.token}
                onChange={(e) => setConfig({ ...config, token: e.target.value })}
                placeholder="eyJhbGciOiJFZERTQ..."
                className="p-3 text-xs font-mono resize-none"
              />
            ) : (
              <Input
                id="settings-token"
                type="password"
                value={config.token}
                onChange={(e) => setConfig({ ...config, token: e.target.value })}
                placeholder="Paste bearer token…"
                className="h-9 px-3.5 font-mono text-xs"
              />
            )}
            <p className="text-xs text-muted-foreground mt-1.5">
              Requires <code className="text-foreground">Clustering:list</code>,{' '}
              <code className="text-foreground">Clustering:manage</code>, and{' '}
              <code className="text-foreground">Clustering:train</code> permissions.
            </p>
          </div>

          {IS_DEV && (
            <div className="border-t border-border/60 pt-3">
              <button
                type="button"
                onClick={() => setShowDevTools((v) => !v)}
                className="text-xs text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5"
              >
                <span>{showDevTools ? '▾' : '▸'} Developer tools</span>
              </button>
              {showDevTools && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
                  <span className="text-muted-foreground">Presets:</span>
                  <button
                    type="button"
                    onClick={() => setConfig({ ...config, baseUrl: 'http://localhost:2080/v2.0', v1BaseUrl: 'http://localhost/v1.0' })}
                    className="text-primary hover:underline"
                  >
                    Local API
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfig({ ...config, baseUrl: '/v2.0', v1BaseUrl: '/v1.0' })}
                    className="text-primary hover:underline"
                  >
                    Vite Proxy
                  </button>
                  <button
                    type="button"
                    onClick={handleResetToken}
                    className="text-primary hover:underline inline-flex items-center gap-1"
                  >
                    <Key className="w-3 h-3" />
                    <span>Fill dev token</span>
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Connection Test Result */}
          {testStatus.message && (
            <div
              className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                testStatus.success
                  ? 'bg-muted/50 border-border text-foreground'
                  : 'bg-rose-500/10 dark:bg-rose-950/35 border-rose-500/35 text-rose-700 dark:text-rose-200'
              }`}
            >
              {testStatus.success ? (
                <CheckCircle2 className="w-4 h-4 text-success shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-destructive shrink-0 mt-0.5" />
              )}
              <span>{testStatus.message}</span>
            </div>
          )}
        </div>

        {/* Footer Actions: Test Connection first on narrow mobile workflow */}
        <DialogFooter className="m-0 flex-col sm:flex-row items-stretch sm:items-center sm:justify-between gap-2.5 px-5 sm:px-6 py-4 rounded-b-xl border-t border-border bg-background/50 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={handleTestConnection}
            disabled={testStatus.loading}
            className="h-auto px-3.5 py-2 text-xs font-semibold"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${testStatus.loading ? 'animate-spin' : ''}`} />
            <span>Test Connection</span>
          </Button>
          <div className="grid grid-cols-2 sm:flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              className="h-auto px-3.5 py-2 text-xs font-semibold"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleSave}
              disabled={!dirty}
              className="h-auto px-4 py-2 text-xs font-semibold"
            >
              Save Changes
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
