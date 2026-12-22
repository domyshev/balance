import { lazy, Suspense, type ReactNode } from 'react'
import { Alert, Box, Button, CircularProgress, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'

import type { ChartSeries } from './CalendarBarChart'

const CalendarBarChart = lazy(() => import('./CalendarBarChart'))
const intervals = [{ key: 'day', label: 'Days' }, { key: 'week', label: 'Weeks' }, { key: 'month', label: 'Months' }] as const
export type ChartInterval = typeof intervals[number]['key']

export function CalendarChartPanel({ label, interval, setInterval, series, controls, empty, error, retry }: {
  label: string
  interval: ChartInterval
  setInterval: (interval: ChartInterval) => void
  controls?: ReactNode
  series?: ChartSeries[]
  empty: string
  error: boolean
  retry: () => unknown
}) {
  const loading = <CircularProgress size={26} aria-label={`Loading ${label.toLowerCase()}`} />
  return <Stack component="section" aria-label={label} sx={{
    height: '100%', minWidth: 0, border: '1px solid', borderColor: 'divider', borderRadius: 2, bgcolor: 'background.paper',
  }}>
    <Stack direction="row" sx={{ gap: 1, alignItems: 'center', px: { xs: 1, sm: 1.5 }, pt: 1.25, flexWrap: 'wrap' }}>
      {controls}
      <ToggleButtonGroup exclusive size="small" value={interval} aria-label={`${label} period`}
        onChange={(_, next: ChartInterval | null) => { if (next) setInterval(next) }}
        sx={{ ml: 'auto', '& .MuiToggleButton-root': { px: { xs: 0.75, sm: 1 }, height: 32 } }}>
        {intervals.map(({ key, label }) => <ToggleButton key={key} value={key}>{label}</ToggleButton>)}
      </ToggleButtonGroup>
    </Stack>
    <Box sx={{ flex: 1, minHeight: 0, display: 'grid', alignItems: 'center', justifyItems: 'center' }}>
      {error && <Alert severity="error" action={<Button onClick={() => void retry()}>Retry</Button>}>{label} could not be loaded.</Alert>}
      {!error && (series?.some(({ buckets }) => buckets.some(({ value }) => value !== null))
        ? <Suspense fallback={loading}><CalendarBarChart series={series} interval={interval} /></Suspense>
        : series ? <Typography color="text.secondary" sx={{ px: 2, textAlign: 'center' }}>{empty}</Typography> : loading)}
    </Box>
  </Stack>
}
