import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Box, Button, Card, CircularProgress, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography, useTheme } from '@mui/material'
import { BarChart, type BarSeriesOption } from 'echarts/charts'
import { DataZoomComponent, GridComponent, TooltipComponent, type DataZoomComponentOption, type GridComponentOption, type TooltipComponentOption } from 'echarts/components'
import { init, use as registerECharts, type ComposeOption, type EChartsType } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'

import { useGetActivityStatisticsQuery } from '../../api/healthApi'
import type { components } from '../../api/schema'
import { ActivityFilters } from './ActivityFilters'
import { useActivityTypeFilter } from './useActivityTypeFilter'

registerECharts([BarChart, CanvasRenderer, DataZoomComponent, GridComponent, TooltipComponent])

type Bucket = components['schemas']['ActivityStatisticsBucket']
type Interval = 'day' | 'week' | 'month'
type Metric = Exclude<keyof Bucket, 'start'>
type ChartOptions = ComposeOption<BarSeriesOption | GridComponentOption | DataZoomComponentOption | TooltipComponentOption>

type MetricOption = { key: Metric; label: string; unit: string; divisor: number }
const activityCount: MetricOption = { key: 'count', label: 'Activities', unit: '', divisor: 1 }
const metrics: MetricOption[] = [
  activityCount,
  { key: 'caloriesKcal', label: 'Calories burned', unit: 'kcal', divisor: 1 },
  { key: 'trainingDurationS', label: 'Training time', unit: 'min', divisor: 60 },
  { key: 'elapsedDurationS', label: 'Elapsed duration', unit: 'min', divisor: 60 },
  { key: 'distanceM', label: 'Distance', unit: 'km', divisor: 1_000 },
]
const intervals = [{ key: 'day', label: 'Days' }, { key: 'week', label: 'Weeks' }, { key: 'month', label: 'Months' }] as const
const visiblePeriods = { day: 45, week: 24, month: 18 }
const dateLabel = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
const numberLabel = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

function calendarPeriods(first: string, last: string, interval: Interval) {
  const periods: string[] = []
  const date = new Date(`${first}T00:00:00Z`)
  for (let period = first; period <= last; period = date.toISOString().slice(0, 10)) {
    periods.push(period)
    if (interval === 'month') date.setUTCMonth(date.getUTCMonth() + 1)
    else date.setUTCDate(date.getUTCDate() + (interval === 'week' ? 7 : 1))
  }
  return periods
}

function ActivityChart({ buckets, interval, metric, today }: {
  buckets: Bucket[]
  interval: Interval
  metric: MetricOption
  today: string
}) {
  const theme = useTheme()
  const ref = useRef<HTMLDivElement>(null)
  const chart = useRef<EChartsType | null>(null)
  const periods = useMemo(() => {
    const first = buckets[0]?.start
    const last = buckets.at(-1)?.start ?? today
    return first ? calendarPeriods(first, last > today ? last : today, interval) : []
  }, [buckets, today, interval])
  const values = useMemo(() => {
    const byPeriod = new Map(buckets.map((bucket) => [bucket.start, bucket[metric.key]]))
    return periods.map((period) => {
      const value = byPeriod.get(period)
      return value == null ? null : value / metric.divisor
    })
  }, [buckets, periods, metric])

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const instance = init(element, undefined, { renderer: 'canvas' })
    chart.current = instance
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(element)
    return () => {
      observer.disconnect()
      instance.dispose()
      chart.current = null
    }
  }, [])

  useEffect(() => {
    const axisText = theme.palette.text.secondary
    const lineColor = theme.palette.divider
    const showZoom = periods.length > visiblePeriods[interval]
    const axisLabel = (label: string) => (interval === 'month' ? monthLabel : dateLabel).format(new Date(`${label}T00:00:00Z`))
    const options: ChartOptions = {
      animation: false,
      textStyle: { fontFamily: theme.typography.fontFamily },
      grid: { top: 44, right: 24, bottom: showZoom ? 70 : 34, left: 18, outerBoundsMode: 'same' },
      xAxis: {
        type: 'category', data: periods, axisTick: { alignWithLabel: true }, axisLine: { lineStyle: { color: lineColor } },
        axisLabel: { color: axisText, formatter: axisLabel, hideOverlap: true, showMaxLabel: true },
      },
      yAxis: {
        type: 'value', name: metric.unit, nameTextStyle: { color: axisText }, min: 0,
        minInterval: metric.key === 'count' ? 1 : undefined, axisLabel: { color: axisText },
        splitLine: { lineStyle: { color: lineColor } },
      },
      tooltip: {
        trigger: 'axis', renderMode: 'richText', confine: true, axisPointer: { type: 'shadow' },
        valueFormatter: (value) => typeof value === 'number' ? `${numberLabel.format(value)} ${metric.unit}`.trim() : '—',
      },
      dataZoom: showZoom ? [
        {
          type: 'slider', startValue: periods[periods.length - visiblePeriods[interval]], endValue: periods.at(-1),
          bottom: 12, height: 24, textStyle: { color: axisText }, borderColor: lineColor, labelFormatter: (_value, label) => axisLabel(label),
        },
        { type: 'inside', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false },
      ] : [],
      series: [{ name: metric.label, type: 'bar', data: values, barMaxWidth: 32, itemStyle: { color: theme.palette.primary.main, borderRadius: [3, 3, 0, 0] } }],
    }
    chart.current?.setOption(options, { notMerge: true })
  }, [interval, metric, periods, theme, values])

  return <Box ref={ref} role="img" aria-label={`${metric.label} by ${interval}. Periods without values have no bars.`}
    sx={{ width: '100%', height: { xs: 360, sm: 440 } }} />
}

export default function ActivityStatisticsPage() {
  const type = useActivityTypeFilter()
  const [interval, setInterval] = useState<Interval>('day')
  const [metricKey, setMetric] = useState<Metric>('count')
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const { currentData, isError, refetch } = useGetActivityStatisticsQuery({ type, interval, timeZone })

  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const buckets = currentData?.items ?? []
  const available = metrics.filter(({ key }) => key === 'count' || buckets.some((bucket) => bucket[key] != null))
  const metric = available.find(({ key }) => key === metricKey) ?? activityCount

  return <Stack component="section" aria-label="Activity statistics" spacing={2}>
    <Stack direction="row" sx={{ gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
      <ActivityFilters />
      <TextField select size="small" label="Metric" value={metric.key}
        onChange={(event) => setMetric(event.target.value as Metric)} sx={{
          width: { xs: 155, sm: 180 }, '& .MuiSelect-select': { fontSize: { xs: '0.875rem', sm: '1rem' }, pl: { xs: 1.25, sm: 1.75 } },
        }}>
        {available.map(({ key, label }) => <MenuItem key={key} value={key}>{label}</MenuItem>)}
      </TextField>
      <ToggleButtonGroup exclusive size="small" value={interval} aria-label="Group by"
        onChange={(_, next: Interval | null) => { if (next) setInterval(next) }}
        sx={{ ml: 'auto', '& .MuiToggleButton-root': { px: { xs: 0.75, sm: 1 } } }}>
        {intervals.map(({ key, label }) => <ToggleButton key={key} value={key}>{label}</ToggleButton>)}
      </ToggleButtonGroup>
    </Stack>
    {isError && <Alert severity="error" action={<Button onClick={() => void refetch()}>Retry</Button>}>Activity statistics could not be loaded.</Alert>}
    {!currentData && !isError && <CircularProgress size={26} aria-label="Loading activity statistics" />}
    {currentData && <Card variant="outlined" sx={{ p: { xs: 0.5, sm: 1.5 } }}>
      {buckets.length ? <ActivityChart buckets={buckets} interval={interval} metric={metric} today={today} />
        : <Typography color="text.secondary" sx={{ p: 4, textAlign: 'center' }}>{type === 'all' ? 'No activity statistics yet.' : 'No activities match this filter.'}</Typography>}
    </Card>}
  </Stack>
}
