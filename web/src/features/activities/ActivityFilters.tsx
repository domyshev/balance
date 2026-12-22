import { useDispatch } from 'react-redux'
import { Autocomplete, Box, Chip, TextField } from '@mui/material'
import CheckBoxRounded from '@mui/icons-material/CheckBoxRounded'
import CheckBoxOutlineBlankRounded from '@mui/icons-material/CheckBoxOutlineBlankRounded'

import { FilterPopover } from '../../components/FilterPopover'
import { useActivityTypeFilter } from './useActivityTypeFilter'
import { setActivityType, type AppDispatch } from '../../store'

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
  const selected = types.filter(({ type }) => value.split(',').includes(type))
  return <FilterPopover count={selected.length ? 1 : 0}>
    <Autocomplete multiple disableCloseOnSelect disablePortal size="small" options={types} value={selected}
      onChange={(_, next) => dispatch(setActivityType(types.filter((option) => next.includes(option)).map(({ type }) => type).join(',') || 'all'))}
      renderInput={(params) => <TextField {...params} autoFocus label="Activity Type" />}
      slotProps={{ clearIndicator: { 'aria-label': 'Clear activity types' } }}
      renderOption={(props, option, { selected }) => {
        const { key, ...optionProps } = props
        const Icon = selected ? CheckBoxRounded : CheckBoxOutlineBlankRounded
        return <li key={key} {...optionProps}><Icon fontSize="small" sx={{ mr: 1 }} />{option.label}</li>
      }}
      renderValue={([first, ...rest], getItemProps) => {
        if (!first) return null
        const { key, ...itemProps } = getItemProps({ index: 0 })
        return <>
          <Chip {...itemProps} key={key} size="small" label={first.label} sx={{ height: 21, mx: 0.25 }} />
          {rest.length > 0 && <Box component="span" title={rest.map(({ label }) => label).join(', ')} sx={{ typography: 'caption', whiteSpace: 'nowrap' }}>+{rest.length}</Box>}
        </>
      }}
    />
  </FilterPopover>
}
