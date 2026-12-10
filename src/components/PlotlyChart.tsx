import React, { useEffect, useRef } from 'react'
import Plotly from 'plotly.js-dist-min'
import { useTheme } from './theme-provider'

interface PlotlyChartProps {
  data: any[]
  layout?: any
  config?: any
  className?: string
  /** Called with the clicked point (Plotly event point: trace, pointIndex, customdata, …). */
  onPointClick?: (point: any) => void
}

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  config = {},
  className = 'w-full h-full min-h-[500px]',
  onPointClick,
}) => {
  const containerRef = useRef<HTMLDivElement>(null)
  const clickHandlerRef = useRef(onPointClick)
  const { resolvedTheme } = useTheme()

  useEffect(() => {
    clickHandlerRef.current = onPointClick
  }, [onPointClick])

  useEffect(() => {
    if (!containerRef.current) return
    const el = containerRef.current
    const isDark = resolvedTheme === 'dark'

    const mergedLayout = {
      autosize: true,
      paper_bgcolor: isDark ? '#0b1120' : '#ffffff',
      plot_bgcolor: isDark ? '#020617' : '#f8fafc',
      font: {
        color: isDark ? '#94a3b8' : '#334155',
        family: 'system-ui, -apple-system, sans-serif',
      },
      margin: { l: 44, r: 16, t: 20, b: 36 },
      hoverlabel: {
        bgcolor: isDark ? '#1e293b' : '#ffffff',
        bordercolor: isDark ? '#64748b' : '#94a3b8',
        font: { color: isDark ? '#f8fafc' : '#0f172a', size: 12 },
        // Plotly cuts trace names at 15 chars, so segments sharing a prefix read alike
        namelength: -1,
      },
      ...layout,
      xaxis: {
        gridcolor: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(100, 116, 139, 0.22)',
        zerolinecolor: isDark ? '#334155' : '#94a3b8',
        tickcolor: isDark ? '#475569' : '#94a3b8',
        automargin: true,
        ...(layout.xaxis || {}),
      },
      yaxis: {
        gridcolor: isDark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(100, 116, 139, 0.22)',
        zerolinecolor: isDark ? '#334155' : '#94a3b8',
        tickcolor: isDark ? '#475569' : '#94a3b8',
        automargin: true,
        ...(layout.yaxis || {}),
      },
    }

    const mergedConfig = {
      responsive: true,
      displayModeBar: false,
      displaylogo: false,
      modeBarButtonsToRemove: ['lasso2d', 'select2d'],
      ...config,
    }

    let cancelled = false

    Plotly.react(el, data, mergedLayout, mergedConfig).then((gd: any) => {
      if (cancelled || !el.isConnected) return
      gd.removeAllListeners?.('plotly_click')
      gd.on('plotly_click', (ev: any) => {
        const point = ev?.points?.[0]
        if (point && clickHandlerRef.current) clickHandlerRef.current(point)
      })
    })

    const handleResize = () => {
      if (cancelled || !el.isConnected || null === el.offsetParent || !(el as { _fullLayout?: unknown })._fullLayout) return
      Promise.resolve(Plotly.Plots.resize(el)).catch(() => {})
    }

    const resizeObserver = new ResizeObserver(() => {
      handleResize()
    })
    resizeObserver.observe(el)

    return () => {
      cancelled = true
      resizeObserver.disconnect()
      Plotly.purge(el)
    }
  }, [data, layout, config, resolvedTheme])

  return <div ref={containerRef} className={className} />
}
