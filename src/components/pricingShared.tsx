import React, { useState } from 'react'
import { Check, Copy, FlaskConical, Loader2, Search, XCircle } from 'lucide-react'
import { Button } from './ui/button'
import { Input } from './ui/input'

export const OfferTestForm: React.FC<{ onSubmit: (offerId: string) => void; busy: boolean; label: string; initial?: string }> = ({
  onSubmit,
  busy,
  label,
  initial = '',
}) => {
  const [value, setValue] = useState(initial)
  return (
    <form
      className="flex gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        if (value.trim()) onSubmit(value.trim())
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Offer UUID (e.g. …00000020)"
          className="h-8 pl-8 text-xs"
          aria-label="Offer ID"
        />
      </div>
      <Button type="submit" size="sm" disabled={busy || !value.trim()} className="h-8 px-3 text-xs font-semibold">
        {busy ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
        <span>{label}</span>
      </Button>
    </form>
  )
}

export const CopyButton: React.FC<{ text: string }> = ({ text }) => {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 px-2.5 text-xs font-medium text-muted-foreground"
      onClick={() =>
        navigator.clipboard.writeText(text).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        })
      }
    >
      {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

export const PricingBanner: React.FC<{ text: string; onClose?: () => void }> = ({ text, onClose }) => (
  <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 dark:bg-rose-950/35 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-200">
    <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" />
    <span className="flex-1">{text}</span>
    {onClose && (
      <button onClick={onClose} className="text-rose-700 hover:text-foreground dark:text-rose-200 dark:hover:text-white" aria-label="Dismiss">
        ×
      </button>
    )}
  </div>
)
