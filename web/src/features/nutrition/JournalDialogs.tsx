import { useState, type FormEvent, type ReactNode } from 'react'
import { Alert, Autocomplete, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material'

import { useCreateFoodPauseMutation, useCreateMealMutation, useCreateWeighInMutation, useFinishFoodPauseMutation, useGetFoodCatalogQuery, useSaveManualMeasurementMutation, useSaveWeighInCommentMutation, type FoodCatalogItem, type FoodPause, type MealItemInput, type WeighIn } from '../../api/healthApi'
import { deviceTimeZone, displayDateTime, localDateTime, localTimeOptions } from './time'

type DialogProps = { onClose: () => void; onSaved: () => void }
type LocalTime = { value: string; instant?: string }
const timeZones = [...new Set([deviceTimeZone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])])].sort()
const units = ['g', 'ml', 'piece', 'serving'] as const
type Unit = typeof units[number]

function initialTime() {
  const now = new Date()
  now.setUTCSeconds(0, 0)
  return { value: localDateTime(now, deviceTimeZone), instant: now.toISOString() }
}

function selectedInstant(value: LocalTime, options: string[]) {
  return options.length === 1 ? options[0] : options.find((instant) => instant === value.instant)
}

function DateTimeField({ label, value, options, timeZone, onChange }: {
  label: string
  value: LocalTime
  options: string[]
  timeZone: string
  onChange: (value: LocalTime) => void
}) {
  const [date = '', clock = ''] = value.value.split('T')
  const [dateText, setDateText] = useState(() => {
    const [year, month, day] = date.split('-')
    return year && month && day ? `${day}.${month}.${year.slice(-2)}` : ''
  })
  const completeClock = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock)
  const missingTime = date !== '' && completeClock && options.length === 0
  const invalidClock = clock.length === 5 && !completeClock

  function changeDate(text: string) {
    setDateText(text)
    const match = /^(\d{2})\.(\d{2})\.(\d{2})$/.exec(text)
    let iso = ''
    if (match) {
      const [, day, month, shortYear] = match
      const oldYear = Number(date.slice(0, 4))
      const anchor = oldYear || new Date().getFullYear()
      const year = anchor + ((Number(shortYear) - anchor % 100 + 150) % 100) - 50
      const candidate = `${String(year).padStart(4, '0')}-${month}-${day}`
      const parsed = new Date(`${candidate}T00:00:00Z`)
      if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate) iso = candidate
    }
    onChange({ value: `${iso}T${clock}` })
  }

  return <>
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
      <TextField label={`${label} date`} required placeholder="DD.MM.YY" value={dateText}
        onChange={(event) => changeDate(event.target.value)} error={dateText.length === 8 && !date}
        slotProps={{ htmlInput: { maxLength: 8, pattern: '[0-9]{2}\\.[0-9]{2}\\.[0-9]{2}' } }} fullWidth />
      <TextField label={`${label} time`} required placeholder="HH:mm" value={clock}
        onChange={(event) => onChange({ value: `${date}T${event.target.value.replace(/^(\d{2})(\d{2})$/, '$1:$2')}` })}
        error={missingTime || invalidClock}
        helperText={missingTime ? 'This time does not exist in the selected time zone.' : '24-hour time'}
        slotProps={{ htmlInput: { maxLength: 5, pattern: '(?:[01][0-9]|2[0-3]):[0-5][0-9]' } }}
        fullWidth />
    </Stack>
    {options.length > 1 && <TextField
      select
      required
      label={`${label} offset`}
      helperText="This local time occurs twice. Choose the intended offset."
      value={selectedInstant(value, options) ?? ''}
      onChange={(event) => onChange({ ...value, instant: event.target.value })}
    >
      {options.map((instant) => <MenuItem key={instant} value={instant}>{displayDateTime(instant, timeZone)}</MenuItem>)}
    </TextField>}
  </>
}

export function JournalDialog({ title, children, onSubmit, onClose, saving, ready, error }: {
  title: string
  children: ReactNode
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onClose: () => void
  saving: boolean
  ready: boolean
  error?: string
}) {
  return <Dialog open fullWidth maxWidth="sm" onClose={saving ? undefined : onClose} aria-labelledby="journal-dialog-title">
    <DialogTitle id="journal-dialog-title">{title}</DialogTitle>
    <form onSubmit={onSubmit}>
      <DialogContent dividers sx={{ maxHeight: 'min(60dvh, 620px)' }}>
        <Stack spacing={2}>
          <fieldset disabled={saving} style={{ border: 0, padding: 0, margin: 0, minInlineSize: 0 }}>
            <Stack spacing={2}>{children}</Stack>
          </fieldset>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button type="submit" variant="contained" disabled={saving || !ready}>{saving ? 'Saving…' : 'Save'}</Button>
      </DialogActions>
    </form>
  </Dialog>
}

export function FoodPauseDialog({ record, onClose, onSaved }: DialogProps & { record?: FoodPause }) {
  const [timeZone, setTimeZone] = useState(record?.timeZone ?? deviceTimeZone)
  const [start, setStart] = useState<LocalTime>({ value: '' })
  const [end, setEnd] = useState<LocalTime>(() => {
    const now = initialTime()
    return record ? { ...now, value: localDateTime(new Date(now.instant), record.timeZone) } : now
  })
  const [stillOpen, setStillOpen] = useState(false)
  const [create, createState] = useCreateFoodPauseMutation()
  const [finish, finishState] = useFinishFoodPauseMutation()
  const state = record ? finishState : createState
  const startOptions = localTimeOptions(start.value, timeZone)
  const endOptions = localTimeOptions(end.value, timeZone)
  const startedAt = record?.startedAt ?? selectedInstant(start, startOptions)
  const endedAt = stillOpen ? undefined : selectedInstant(end, endOptions)
  const invalidOrder = startedAt !== undefined && endedAt !== undefined && Date.parse(startedAt) >= Date.parse(endedAt)
  const ready = Boolean(startedAt && (endedAt || stillOpen) && !invalidOrder)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!startedAt || !ready || state.isLoading) return
    const input = { startedAt, timeZone }
    if (!record) {
      const result = await create({ ...input, endedAt })
      if ('data' in result) onSaved()
    } else if (endedAt) {
      const result = await finish({ id: record.id, input: { ...input, endedAt } })
      if ('data' in result) onSaved()
    }
  }

  return <JournalDialog title={record ? 'Finish food pause' : 'Add food pause'} onClose={onClose} onSubmit={(event) => void submit(event)}
    saving={state.isLoading} ready={ready}
    error={state.error && ('data' in state.error ? state.error.data.message : 'Could not save your food pause.')}
  >
    {record ? <Typography variant="body2">Started {displayDateTime(record.startedAt, timeZone)}</Typography> : <>
      <Autocomplete disableClearable options={timeZones} value={timeZone} onChange={(_event, zone) => {
        setTimeZone(zone)
        setStart({ value: start.value })
        setEnd({ value: end.value })
      }} renderInput={(params) => <TextField {...params} label="Time zone" />} />
      <DateTimeField label="Started at" value={start} options={startOptions} onChange={setStart} timeZone={timeZone} />
      <FormControlLabel label="Still in progress" control={<Checkbox checked={stillOpen} onChange={(event) => setStillOpen(event.target.checked)} />} />
    </>}
    {!stillOpen && <DateTimeField label="Ended at" value={end} options={endOptions} onChange={setEnd} timeZone={timeZone} />}
    {invalidOrder && <Alert severity="error">The end must be after the start.</Alert>}
  </JournalDialog>
}

type MealDraftItem = { id: number; name: string; kcal: string; catalogItem: FoodCatalogItem | null; amount: string; unit: Unit }

function emptyItem(id: number): MealDraftItem {
  return { id, name: '', kcal: '', catalogItem: null, amount: '1', unit: 'serving' }
}

function mealItem(draft: MealDraftItem): MealItemInput | undefined {
  const quantity = { amount: Number(draft.amount), unit: draft.unit }
  if (!(quantity.amount >= 0.000001 && quantity.amount <= 1_000_000)) return
  if (draft.catalogItem) return { quantity, catalogItemId: draft.catalogItem.id }
  const name = draft.name.trim()
  const kcal = Number(draft.kcal)
  if (!name || !(kcal >= 0 && kcal <= 1_000_000)) return
  const energy = draft.kcal === '' ? undefined : { ...quantity, kcal }
  return { quantity, food: { name, energy } }
}

function MealItemFields({ item, index, removable, onChange, onRemove }: {
  item: MealDraftItem
  index: number
  removable: boolean
  onChange: (item: MealDraftItem) => void
  onRemove: () => void
}) {
  const [source, setSource] = useState<'manual' | 'catalog'>('manual')
  const [search, setSearch] = useState('')
  const { currentData, isFetching, isError } = useGetFoodCatalogQuery({ limit: 30, query: search.trim() }, { skip: source !== 'catalog' })
  const basis = item.catalogItem?.recipe?.yield ?? item.catalogItem?.energy
  return <Stack spacing={1.5} role="group" aria-label={`Food item ${index + 1}`} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
    <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
      <Typography sx={{ fontWeight: 650 }}>Food item {index + 1}</Typography>
      {removable && <Button size="small" onClick={onRemove} aria-label={`Remove food item ${index + 1}`}>Remove</Button>}
    </Stack>
    <TextField select size="small" label="Source" value={source} onChange={(event) => {
      const next = event.target.value as typeof source
      setSource(next)
      onChange(emptyItem(item.id))
      setSearch('')
    }}>
      <MenuItem value="manual">Enter food</MenuItem>
      <MenuItem value="catalog">Food catalog</MenuItem>
    </TextField>
    {source === 'manual' ? <>
      <TextField size="small" required label="Food name" value={item.name} onChange={(event) => onChange({ ...item, name: event.target.value })} slotProps={{ htmlInput: { maxLength: 200 } }} />
      <TextField size="small" label="Calories for this amount (kcal)" value={item.kcal} onChange={(event) => onChange({ ...item, kcal: event.target.value })}
        type="number" slotProps={{ htmlInput: { min: 0, max: 1_000_000, step: 'any' } }} />
    </> : <Autocomplete
      size="small"
      options={currentData?.items ?? []}
      value={item.catalogItem}
      loading={isFetching}
      noOptionsText={isError ? 'Could not load catalog' : 'No matching foods'}
      filterOptions={(options) => options}
      getOptionLabel={(food) => food.name}
      getOptionKey={(food) => food.id}
      isOptionEqualToValue={(option, value) => option.id === value.id}
      onInputChange={(_event, value, reason) => { if (reason === 'input' || reason === 'clear') setSearch(value) }}
      onChange={(_event, food) => {
        const quantity = food?.recipe?.yield ?? food?.energy
        onChange({ ...item, name: '', catalogItem: food, amount: String(quantity?.amount ?? 1), unit: quantity?.unit ?? 'serving' })
      }}
      renderInput={(params) => <TextField {...params} required label="Choose a catalog item" />}
    />}
    <Stack direction="row" spacing={1.5}>
      <TextField size="small" required fullWidth label="Amount" type="number" value={item.amount}
        onChange={(event) => onChange({ ...item, amount: event.target.value })}
        slotProps={{ htmlInput: { min: 0.000001, max: 1_000_000, step: 'any' } }} />
      <TextField select size="small" fullWidth label="Unit" value={item.unit} disabled={Boolean(basis)}
        onChange={(event) => onChange({ ...item, unit: event.target.value as Unit })}>
        {units.map((unit) => <MenuItem key={unit} value={unit}>{unit}</MenuItem>)}
      </TextField>
    </Stack>
  </Stack>
}

export function MealDialog({ onClose, onSaved }: DialogProps) {
  const [time, setTime] = useState<LocalTime>(initialTime)
  const [name, setName] = useState('')
  const [items, setItems] = useState(() => [emptyItem(0)])
  const [nextId, setNextId] = useState(1)
  const [save, state] = useCreateMealMutation()
  const options = localTimeOptions(time.value, deviceTimeZone)
  const eatenAt = selectedInstant(time, options)
  const portions = items.map(mealItem)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!eatenAt || !portions.every((item) => item !== undefined) || state.isLoading) return
    const result = await save({ name, eatenAt, items: portions })
    if ('data' in result) onSaved()
  }

  return <JournalDialog title="Add meal" onClose={onClose} onSubmit={(event) => void submit(event)}
    saving={state.isLoading} ready={Boolean(eatenAt && portions.every(Boolean))}
    error={state.error && ('data' in state.error ? state.error.data.message : 'Could not save your meal.')}
  >
    <TextField label="Meal name (optional)" value={name} onChange={(event) => setName(event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
    <DateTimeField label="Eaten at" value={time} options={options} onChange={setTime} timeZone={deviceTimeZone} />
    <Typography variant="caption" color="text.secondary">{deviceTimeZone}</Typography>
    {items.map((item, index) => <MealItemFields key={item.id} item={item} index={index} removable={items.length > 1}
      onChange={(updated) => setItems((current) => current.map((entry) => entry.id === item.id ? updated : entry))}
      onRemove={() => setItems((current) => current.filter((entry) => entry.id !== item.id))}
    />)}
    {items.length < 50 && <Button onClick={() => { setItems([...items, emptyItem(nextId)]); setNextId(nextId + 1) }} sx={{ alignSelf: 'flex-start' }}>Add another food</Button>}
  </JournalDialog>
}

export function WeighInDialog({ record, editMeasurement = false, onClose, onSaved }: DialogProps & {
  record?: WeighIn
  editMeasurement?: boolean
}) {
  const [time, setTime] = useState<LocalTime>(() => record
    ? { value: localDateTime(new Date(record.measuredAt), deviceTimeZone), instant: new Date(record.measuredAt).toISOString() }
    : initialTime())
  const [weight, setWeight] = useState(record ? String(record.weightKg) : '')
  const [comment, setComment] = useState(record?.comment ?? '')
  const [create, createState] = useCreateWeighInMutation()
  const [updateComment, commentState] = useSaveWeighInCommentMutation()
  const [updateMeasurement, measurementState] = useSaveManualMeasurementMutation()
  const state = editMeasurement ? measurementState : record ? commentState : createState
  const options = localTimeOptions(time.value, deviceTimeZone)
  const initialWall = record && localDateTime(new Date(record.measuredAt), deviceTimeZone)
  const measuredAt = record && time.instant && time.value === initialWall ? record.measuredAt : selectedInstant(time, options)
  const weightKg = Number(weight)
  const commentTooLong = Array.from(comment).length > 4000
  const showMeasurement = !record || editMeasurement
  const ready = showMeasurement
    ? Boolean(measuredAt && weightKg > 0 && weightKg <= 1000 && (!record ? !commentTooLong : weightKg !== record.weightKg || measuredAt !== record.measuredAt))
    : !commentTooLong && comment !== (record?.comment ?? '')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || state.isLoading) return
    if (record && !editMeasurement) {
      const result = await updateComment({ id: record.id, comment })
      if ('data' in result) onSaved()
    } else if (measuredAt) {
      const result = record
        ? await updateMeasurement({ id: record.id, measuredAt, weightKg })
        : await create({ measuredAt, weightKg, comment, source: 'manual' })
      if ('data' in result) onSaved()
    }
  }

  return <JournalDialog title={editMeasurement ? 'Edit measurement' : record ? 'Edit weigh-in comment' : 'Add weigh-in'} onClose={onClose} onSubmit={(event) => void submit(event)}
    saving={state.isLoading} ready={ready}
    error={state.error && ('data' in state.error ? state.error.data.message : 'Could not save your weigh-in.')}
  >
    {showMeasurement && <>
      <TextField required label="Weight (kg)" type="number" value={weight} onChange={(event) => setWeight(event.target.value)}
        slotProps={{ htmlInput: { min: 0, max: 1000, step: 'any', inputMode: 'decimal' } }} />
      <DateTimeField label="Measured at" value={time} options={options} onChange={setTime} timeZone={deviceTimeZone} />
      <Typography variant="caption" color="text.secondary">{deviceTimeZone}</Typography>
    </>}
    {!editMeasurement && <TextField label="Comment (optional)" multiline minRows={3} maxRows={7} value={comment} onChange={(event) => setComment(event.target.value)}
      autoFocus={Boolean(record)} error={commentTooLong} helperText={commentTooLong ? 'Use 4,000 characters or fewer.' : undefined} />}
  </JournalDialog>
}
