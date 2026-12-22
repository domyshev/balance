import { useMemo } from 'react'
import { Box, FormControl, InputLabel, ListItemText, MenuItem, Select, Stack } from '@mui/material'

import { useGetActivityStatisticsQuery } from '../../api/healthApi'
import type { components } from '../../api/schema'
import { CalendarChartPanel } from '../../components/charts/CalendarChartPanel'
import { useChartInterval, useStoredPreference } from '../../components/records/useStoredPreference'

type Bucket = components['schemas']['ActivityStatisticsBucket']
type Metric = Exclude<keyof Bucket, 'start'>
type MetricOption = { key: Metric; label: string; unit: string; divisor: number; color: string }
const activityCount: MetricOption = { key: 'count', label: 'Activities', unit: '', divisor: 1, color: '#ef4444' }
const metrics: MetricOption[] = [
  activityCount,
  { key: 'caloriesKcal', label: 'Calories burned', unit: 'kcal', divisor: 1, color: '#cb8a18' },
  { key: 'trainingDurationS', label: 'Training time', unit: 'min', divisor: 60, color: '#078c81' },
  { key: 'elapsedDurationS', label: 'Elapsed duration', unit: 'min', divisor: 60, color: '#a270e0' },
  { key: 'distanceM', label: 'Distance', unit: 'km', divisor: 1_000, color: '#398de2' },
]

export function ActivityChartPanel({ type }: { type: string }) {
  const [interval, setInterval] = useChartInterval('activities')
  const [metricKeys, setMetrics] = useStoredPreference<Metric[]>('activities:chart-metrics', ['count'])
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const { currentData, isError, refetch } = useGetActivityStatisticsQuery({ type, interval, timeZone }, { refetchOnMountOrArgChange: true })
  const available = useMemo(() =>
    metrics.filter(({ key }) => key === 'count' || currentData?.items.some((bucket) => bucket[key] != null)), [currentData])
  const selected = useMemo(() => {
    const options = available.filter(({ key }) => metricKeys.includes(key))
    return options.length ? options : [activityCount]
  }, [available, metricKeys])
  const chartSeries = useMemo(() => currentData && selected.map((metric) => ({
    label: metric.label, unit: metric.unit, color: metric.color, wholeNumbers: metric.key === 'count',
    buckets: currentData.items.map((bucket) => {
      const value = bucket[metric.key]
      return { start: bucket.start, value: value == null ? null : value / metric.divisor }
    }),
  })), [selected, currentData])

  return <CalendarChartPanel label="Activity statistics" interval={interval} setInterval={setInterval}
    series={chartSeries} error={isError} retry={refetch}
    empty={type === 'all' ? 'No activity statistics yet.' : 'No activity statistics match this filter.'}
    controls={<>
      <FormControl size="small" sx={{ width: { xs: 145, sm: 180 } }}>
        <InputLabel id="activity-metrics-label">Metrics</InputLabel>
        <Select labelId="activity-metrics-label" label="Metrics" multiple value={selected.map(({ key }) => key)}
          onChange={({ target }) => {
            if (typeof target.value === 'string') return
            const next = target.value
            if (!next.length) return
            setMetrics([...metricKeys.filter((key) => !available.some((option) => option.key === key)), ...next])
          }}
          renderValue={(keys) => keys.length > 1 ? `${keys.length} selected` : available.find(({ key }) => key === keys[0])?.label}>
          {available.map(({ key, label, color }) => <MenuItem key={key} value={key}>
            <Box component="span" sx={{ width: 10, height: 10, borderRadius: '2px', bgcolor: color, mr: 1 }} />
            <ListItemText primary={label} />
          </MenuItem>)}
        </Select>
      </FormControl>
      {!!chartSeries && chartSeries.length > 1 && <Stack direction="row" component="ul" sx={{
        listStyle: 'none', m: 0, p: 0, gap: { xs: 0.75, sm: 1.25 }, flexWrap: 'wrap',
        order: { xs: 1, md: 0 }, flexBasis: { xs: '100%', md: 'auto' }, typography: 'caption', color: 'text.secondary',
      }}>
        {chartSeries.map(({ label, color }) => <Box component="li" key={label} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <Box component="span" sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: color }} />{label}
        </Box>)}
      </Stack>}
    </>} />
}
