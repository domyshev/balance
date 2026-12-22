import { useEffect, useMemo, useRef } from 'react'
import { Box, useTheme } from '@mui/material'
import { BarChart, type BarSeriesOption } from 'echarts/charts'
import { DataZoomComponent, GridComponent, TooltipComponent, type DataZoomComponentOption, type GridComponentOption, type TooltipComponentOption } from 'echarts/components'
import { init, use as registerECharts, type ComposeOption, type EChartsType } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'

import type { ChartInterval } from './CalendarChartPanel'

registerECharts([BarChart, CanvasRenderer, DataZoomComponent, GridComponent, TooltipComponent])

type ChartOptions = ComposeOption<BarSeriesOption | GridComponentOption | DataZoomComponentOption | TooltipComponentOption>

const visiblePeriods = { day: 45, week: 24, month: 18 }
const dateLabel = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' })
const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
const numberLabel = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

function calendarPeriods(first: string, last: string, interval: ChartInterval) {
  const periods: string[] = []
  const date = new Date(`${first}T00:00:00Z`)
  for (let period = first; period <= last; period = date.toISOString().slice(0, 10)) {
    periods.push(period)
    if (interval === 'month') date.setUTCMonth(date.getUTCMonth() + 1)
    else date.setUTCDate(date.getUTCDate() + (interval === 'week' ? 7 : 1))
  }
  return periods
}

export type PeriodValue = { start: string; value: number | null }
export type ChartSeries = {
  label: string
  unit: string
  wholeNumbers?: boolean
  color?: string
  buckets: PeriodValue[]
}

export default function CalendarBarChart({ series, interval }: {
  series: ChartSeries[]
  interval: ChartInterval
}) {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const theme = useTheme()
  const ref = useRef<HTMLDivElement>(null)
  const chart = useRef<EChartsType | null>(null)
  const periods = useMemo(() => {
    const starts = series.map(({ buckets }) => buckets[0]?.start).filter((start): start is string => Boolean(start))
    const ends = series.map(({ buckets }) => buckets.at(-1)?.start ?? today)
    const first = starts.sort()[0]
    const last = [...ends, today].sort().at(-1) ?? today
    return first ? calendarPeriods(first, last, interval) : []
  }, [series, today, interval])
  const mixedUnits = new Set(series.map(({ unit }) => unit)).size > 1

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
    const amounts = series.map(({ buckets }) => {
      const byPeriod = new Map(buckets.map(({ start, value }) => [start, value]))
      return periods.map((period) => byPeriod.get(period) ?? null)
    })
    const maxima = new Map<string, number>()
    for (const [index, { unit }] of series.entries()) {
      const maximum = amounts[index]?.reduce<number>((max, value) => Math.max(max, value ?? 0), 0) ?? 0
      maxima.set(unit, Math.max(maximum, maxima.get(unit) ?? 0))
    }
    const options: ChartOptions = {
      animation: false,
      textStyle: { fontFamily: theme.typography.fontFamily },
      grid: { top: 44, right: 24, bottom: showZoom ? 70 : 34, left: 18, outerBoundsMode: 'same' },
      xAxis: {
        type: 'category', data: periods, axisTick: { alignWithLabel: true }, axisLine: { lineStyle: { color: lineColor } },
        axisLabel: { color: axisText, formatter: axisLabel, hideOverlap: true, showMaxLabel: true },
      },
      yAxis: {
        type: 'value', name: mixedUnits ? '% of unit max' : series[0]?.unit,
        nameTextStyle: { color: axisText }, min: 0, max: mixedUnits ? 100 : undefined,
        minInterval: series[0]?.wholeNumbers ? 1 : undefined, axisLabel: { color: axisText },
        splitLine: { lineStyle: { color: lineColor } },
      },
      tooltip: {
        trigger: 'axis', renderMode: 'richText', confine: true, axisPointer: { type: 'shadow' },
      },
      dataZoom: showZoom ? [
        {
          type: 'slider', startValue: periods[periods.length - visiblePeriods[interval]], endValue: periods.at(-1),
          bottom: 12, height: 24, textStyle: { color: axisText }, borderColor: lineColor, labelFormatter: (_value, label) => axisLabel(label),
        },
        { type: 'inside', zoomOnMouseWheel: 'ctrl', moveOnMouseWheel: false },
      ] : [],
      series: series.map(({ label, unit, color }, index) => {
        const values = amounts[index] ?? []
        const scale = maxima.get(unit) || 1
        return {
          name: label, type: 'bar', barMaxWidth: 32,
          data: mixedUnits ? values.map((value) => value === null ? null : value * 100 / scale) : values,
          itemStyle: { color: color ?? theme.palette.primary.main, borderRadius: [3, 3, 0, 0] },
          tooltip: { valueFormatter: (_value, dataIndex) => {
            const amount = values[dataIndex]
            return amount == null ? '—' : `${numberLabel.format(amount)} ${unit}`.trim()
          } },
        }
      }),
    }
    chart.current?.setOption(options, { notMerge: true })
  }, [interval, mixedUnits, periods, series, theme])

  return <Box ref={ref} role="img" aria-label={`${series.map(({ label }) => label).join(', ')} by ${interval}. Periods without values have no bars.`}
    sx={{ width: '100%', height: '100%' }} />
}
