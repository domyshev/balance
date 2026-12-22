import { formatDateTime } from '../../dateFormat'
import type { ReactNode } from 'react'
import { Link as RouterLink } from 'react-router-dom'
import AccessTimeRounded from '@mui/icons-material/AccessTimeRounded'
import FavoriteRounded from '@mui/icons-material/FavoriteRounded'
import LocalFireDepartmentRounded from '@mui/icons-material/LocalFireDepartmentRounded'
import StraightenRounded from '@mui/icons-material/StraightenRounded'
import {
  Box,
  Card,
  CardActionArea,
  CardContent,
  Link,
  Stack,
  Typography,
} from '@mui/material'

import { useGetActivitiesInfiniteQuery, type Activity } from '../../api/healthApi'
import { RecordViews, RecordViewToggle, type RecordColumn } from '../../components/records/RecordViews'
import { ChartRecordsLayout } from '../../components/charts/ChartRecordsLayout'
import { ActivityChartPanel } from './ActivityChartPanel'
import { useRecordView } from '../../components/records/useStoredPreference'
import { ActivityIcon } from './ActivityIcon'
import { ActivityFieldSettings, useActivityFields } from './ActivityFieldSettings'
import { fieldLabels, fieldValue, type Field } from './activityFields'

import { ActivityFilters } from './ActivityFilters'
import { useActivityTypeFilter } from './useActivityTypeFilter'

function ActivityCard({ activity }: { activity: Activity }) {
  const { fields } = useActivityFields(activity.type, 'list')
  const icons: Partial<Record<Field, ReactNode>> = {
    distanceM: <StraightenRounded color="action" fontSize="small" />,
    durationS: <AccessTimeRounded color="action" fontSize="small" />,
    averageHrBpm: <FavoriteRounded color="error" fontSize="small" />,
    caloriesKcal: <LocalFireDepartmentRounded color="warning" fontSize="small" />,
  }
  return (
    <Card sx={{ height: '100%', borderRadius: '16px', position: 'relative' }}>
      <Box sx={{ position: 'absolute', right: 12, top: 12, zIndex: 1 }}><ActivityFieldSettings type={activity.type} view="list" /></Box>
      <CardActionArea component={RouterLink} sx={{ height: '100%', p: 0.5 }} to={`/activities/${activity.id}`}>
        <CardContent>
          <Stack spacing={2}>
            <Stack direction="row" spacing={2} sx={{ alignItems: 'flex-start', justifyContent: 'space-between', pr: 5 }}>
              <ActivityIcon activity={activity} />
              <Typography color="text.secondary" sx={{ textAlign: 'right' }} variant="caption">
                {activity.startedAt ? formatDateTime(new Date(activity.startedAt)) : 'Date unavailable'}
              </Typography>
            </Stack>
            <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 2.5 }}>
              {fields.map((field) => {
                if (activity.type === 'swimming' && (field === 'averagePacePer100mS' || field === 'swimEnvironment')) return null
                const value = fieldValue(activity, field)
                return value === undefined ? null : <Stack key={field} direction="row" spacing={0.75} sx={{ alignItems: 'center' }} title={fieldLabels[field]}>
                  {icons[field] ?? <Typography color="text.secondary" variant="caption">{fieldLabels[field]}:</Typography>}
                  <Typography>{value}</Typography>
                </Stack>
              })}
            </Stack>
            {activity.type === 'swimming' && ((fields.includes('swimEnvironment') && activity.swimEnvironment) || (fields.includes('averagePacePer100mS') && activity.averagePacePer100mS !== undefined)) && <Typography color="text.secondary" variant="body2">
              {[fields.includes('swimEnvironment') ? fieldValue(activity, 'swimEnvironment') : undefined, fields.includes('averagePacePer100mS') ? fieldValue(activity, 'averagePacePer100mS') : undefined].filter(Boolean).join(' · ')}
            </Typography>}
          </Stack>
        </CardContent>
      </CardActionArea>
    </Card>
  )
}

const columns: RecordColumn<Activity>[] = [
  { id: 'name', header: 'Activity', size: 240, render: (activity) =>
    <Link component={RouterLink} to={`/activities/${activity.id}`} underline="hover" sx={{ fontWeight: 700, textTransform: activity.name ? undefined : 'capitalize' }}>{activity.name || activity.type}</Link> },
  { id: 'type', header: 'Type', size: 120, render: (activity) => <Box sx={{ textTransform: 'capitalize' }}>{activity.type}</Box> },
  { id: 'date', header: 'Started', size: 180, render: (activity) => activity.startedAt && formatDateTime(new Date(activity.startedAt)) },
  ...(['durationS', 'distanceM', 'caloriesKcal', 'averageHrBpm'] as const).map((field) => ({
    id: field, header: fieldLabels[field], size: 136, render: (activity: Activity) => fieldValue(activity, field),
  })),
]

export function ActivitiesPage() {
  const type = useActivityTypeFilter()
  const query = useGetActivitiesInfiniteQuery({ type })
  const view = useRecordView('activities')

  return (
    <Box component="section" aria-label="Activities">
      <Stack direction="row" sx={{ alignItems: 'center', mb: 2 }}>
        <ActivityFilters />
        <RecordViewToggle settings={view} columns={columns} />
      </Stack>
      <ChartRecordsLayout section="activities" chart={<ActivityChartPanel type={type} />}>
        <RecordViews fill section="activities" label="Activities" settings={view} query={query} filterKey={type}
          columns={columns} renderTile={(activity) => <ActivityCard activity={activity} />} empty={(
            <Card sx={{ p: 5, textAlign: 'center' }}>
              <Typography component="h2" variant="h6">{type === 'all' ? 'No activities yet' : `No ${type.replaceAll(',', ' or ')} activities`}</Typography>
              <Typography color="text.secondary">
                {type === 'all' ? 'Connect Garmin and run your first sync.' : 'Choose another filter or run a new sync.'}
              </Typography>
            </Card>
          )} />
      </ChartRecordsLayout>
    </Box>
  )
}
