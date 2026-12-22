import { useRef, useState, type ReactNode } from 'react'
import { Box } from '@mui/material'

import { useStoredPreference } from '../records/useStoredPreference'

const minChartHeight = 210
const minRecordsHeight = 170
const dividerHeight = 18
const maxChartHeight = 620

export function ChartRecordsLayout({ section, chart, children }: { section: string; chart: ReactNode; children: ReactNode }) {
  const [height, setHeight] = useStoredPreference(`${section}:chart-height`, 280)
  const [dragHeight, setDragHeight] = useState<number>()
  const layout = useRef<HTMLDivElement>(null)
  const chartPane = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointerId: number; y: number; height: number } | null>(null)

  function clamp(value: number) {
    const maximum = Math.min(maxChartHeight, (layout.current?.clientHeight ?? 0) - dividerHeight - minRecordsHeight)
    return Math.max(minChartHeight, Math.min(maximum, Math.round(value)))
  }

  return <Box ref={layout} sx={{
    height: { xs: 'max(458px, calc(100dvh - 130px))', sm: 'max(480px, calc(100dvh - 134px))' },
    display: 'grid', minWidth: 0,
    gridTemplateRows: `min(${dragHeight ?? height}px, calc(100% - ${minRecordsHeight + dividerHeight}px)) ${dividerHeight}px minmax(0, 1fr)`,
  }}>
    <Box ref={chartPane} sx={{ minHeight: 0, minWidth: 0 }}>{chart}</Box>
    <Box component="div" role="separator" aria-label="Resize chart" aria-orientation="horizontal"
      aria-valuenow={dragHeight ?? height} aria-valuemin={minChartHeight} aria-valuemax={maxChartHeight} tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || !chartPane.current) return
        event.preventDefault()
        event.currentTarget.focus()
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointerId: event.pointerId, y: event.clientY, height: chartPane.current.clientHeight }
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return
        setDragHeight(clamp(drag.current.height + event.clientY - drag.current.y))
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return
        if (event.clientY !== drag.current.y) setHeight(clamp(drag.current.height + event.clientY - drag.current.y))
        setDragHeight(undefined)
        drag.current = null
      }}
      onLostPointerCapture={() => { drag.current = null; setDragHeight(undefined) }}
      onKeyDown={(event) => {
        if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
        event.preventDefault()
        const actualHeight = chartPane.current?.clientHeight ?? height
        const next = event.key === 'Home' ? minChartHeight : event.key === 'End' ? maxChartHeight
          : actualHeight + (event.key === 'ArrowUp' ? -16 : 16)
        setHeight(clamp(next))
      }}
      sx={{
        display: 'flex', alignItems: 'center', cursor: 'row-resize', touchAction: 'none', outlineOffset: '-2px',
        '&::before': { content: '""', width: '100%', height: '2px', bgcolor: 'divider' },
        '&:hover::before, &:focus-visible::before': { bgcolor: 'primary.main' },
      }} />
    <Box sx={{ minHeight: 0, minWidth: 0 }}>{children}</Box>
  </Box>
}
