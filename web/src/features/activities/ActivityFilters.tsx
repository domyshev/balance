import { useDispatch } from 'react-redux'
import { Box, ToggleButton, ToggleButtonGroup, Tooltip } from '@mui/material'

import { setActivityType, type AppDispatch } from '../../store'
import { recordControlHeight } from '../../components/records/RecordViews'
import { ActivityGlyph } from './ActivityIcon'
import { useActivityTypeFilter } from './useActivityTypeFilter'

const types = [
  { type: 'running', label: 'Running' },
  { type: 'cycling', label: 'Cycling' },
  { type: 'walking', label: 'Walking' },
  { type: 'swimming', label: 'Swimming' },
  { type: 'strength', label: 'Strength' },
  { type: 'cardio', label: 'Cardio' },
  { type: 'elliptical', label: 'Elliptical' },
  { type: 'other', label: 'Other' },
]

export function ActivityFilters() {
  const value = useActivityTypeFilter()
  const dispatch = useDispatch<AppDispatch>()
  const selected = value === 'all' ? [] : value.split(',')
  return <ToggleButtonGroup size="small" value={selected} aria-label="Activity types"
    onChange={(_, next: string[]) => dispatch(setActivityType(types.filter(({ type }) => next.includes(type)).map(({ type }) => type).join(',') || 'all'))}
    sx={{
      flexShrink: 1, minWidth: 0, flexWrap: 'wrap',
      '& .MuiToggleButton-root': {
        width: { xs: 26, sm: 36 }, height: recordControlHeight, p: { xs: 0.25, sm: 0.5 },
        '&.Mui-selected': { color: 'primary.main', bgcolor: 'action.selected' },
        '& svg': { maxWidth: '100%', maxHeight: '100%', fontSize: { xs: 18, sm: 22 } },
      },
    }}>
    {types.map(({ type, label }) => <Tooltip key={type} title={label} arrow>
      <ToggleButton value={type} aria-label={label}>
        <Box component="span" aria-hidden="true" sx={{ width: '100%', height: '100%', display: 'grid', placeItems: 'center' }}>
          <ActivityGlyph type={type} />
        </Box>
      </ToggleButton>
    </Tooltip>)}
  </ToggleButtonGroup>
}
