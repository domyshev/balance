import { useMemo, useState, type ReactNode } from 'react'
import { Alert, Box, Button, Card, CardContent, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'

import {
  journalItems, useBrowseFoodCatalogInfiniteQuery, useGetFoodPausesInfiniteQuery, useGetMealsInfiniteQuery, useGetWeighInsInfiniteQuery,
  useGetWeighInStatisticsQuery, useDeleteWeighInMutation,
  type CatalogScope, type FoodCatalogItem, type FoodPause, type FoodPortion, type Meal, type WeighIn,
} from '../../api/healthApi'
import { mockMode } from '../../api/mockMode'
import { RecordViews, RecordViewToggle, recordControlHeight, type RecordColumn } from '../../components/records/RecordViews'
import { CalendarChartPanel } from '../../components/charts/CalendarChartPanel'
import { ChartRecordsLayout } from '../../components/charts/ChartRecordsLayout'
import { useRecordView, useChartInterval, useStoredPreference } from '../../components/records/useStoredPreference'
import { CatalogDetails } from './CatalogDetails'
import { FoodPhoto } from './FoodPhoto'
import { FoodPauseDialog, MealDialog, WeighInDialog } from './JournalDialogs'
import { displayDateTime } from './time'

const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

function calorieLabel(calories: FoodPortion['calories']) {
  if (calories.complete) return `${numbers.format(calories.knownKcal)} kcal`
  return calories.knownKcal > 0 ? `${numbers.format(calories.knownKcal)} kcal known` : 'Calories unknown'
}

function JournalTile({ children }: { children: ReactNode }) {
  return <Card variant="outlined" sx={{ height: '100%' }}><CardContent>{children}</CardContent></Card>
}

function EmptyJournal({ children }: { children: ReactNode }) {
  return <Typography color="text.secondary">{children}</Typography>
}

function EntryDetails({ name, children, onClose }: { name: string; children: ReactNode; onClose: () => void }) {
  return <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="entry-details-title">
    <DialogTitle id="entry-details-title" sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
      {name}<Button onClick={onClose} size="small">Close</Button>
    </DialogTitle>
    <DialogContent>{children}</DialogContent>
  </Dialog>
}

function Portions({ portions, photoPath, editable }: { portions: FoodPortion[]; photoPath: string; editable: boolean }) {
  return <Stack component="ul" spacing={0.75} sx={{ pl: 2.5, my: 1 }}>
    {portions.map((portion, index) => <Box component="li" key={index}>
      <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
        {portion.food.name} · {numbers.format(portion.quantity.amount)} {portion.quantity.unit} · {calorieLabel(portion.calories)}
      </Typography>
      <FoodPhoto path={`${photoPath}/${index}/photo`} name={portion.food.name} hasPhoto={portion.hasPhoto} editable={editable} />
    </Box>)}
  </Stack>
}

function mealName(meal: Meal) {
  return meal.name || meal.items.map((item) => item.food.name).join(', ') || 'Meal'
}

function MealContent({ meal }: { meal: Meal }) {
  return <>
    <Typography variant="body2" color="text.secondary"><time dateTime={meal.eatenAt}>{displayDateTime(meal.eatenAt)}</time></Typography>
    <Typography sx={{ mt: 1, fontWeight: 700 }}>{calorieLabel(meal.calories)}</Typography>
    <FoodPhoto path={`/v1/meals/${meal.id}/photo`} name={meal.name || 'Meal'} hasPhoto={meal.hasPhoto} editable />
    <Portions portions={meal.items} photoPath={`/v1/meals/${meal.id}/items`} editable />
  </>
}

export function MealsPage() {
  const view = useRecordView('meals')
  const [selected, setSelected] = useState<string>()
  const [adding, setAdding] = useState(false)
  const query = useGetMealsInfiniteQuery(undefined, { refetchOnMountOrArgChange: true })
  const meal = query.currentData?.pages.flatMap((page) => page.items).find(({ id }) => id === selected)
  const columns: RecordColumn<Meal>[] = [
    { id: 'name', header: 'Meal', size: 240, render: (meal) => <Button size="small" onClick={() => setSelected(meal.id)} sx={{ textAlign: 'left' }}>{mealName(meal)}</Button> },
    { id: 'date', header: 'Eaten at', size: 180, render: ({ eatenAt }) => displayDateTime(eatenAt) },
    { id: 'calories', header: 'Calories', render: ({ calories }) => calorieLabel(calories) },
    { id: 'items', header: 'Foods', size: 260, render: ({ items }) => items.map(({ food }) => food.name).join(', ') },
  ]
  return <>
    <Stack direction="row" spacing={1} sx={{ mb: 2, alignItems: 'center' }}>
      <Button variant="outlined" onClick={() => setAdding(true)}>Add meal</Button>
      <RecordViewToggle settings={view} columns={columns} />
    </Stack>
    <RecordViews section="meals" label="Meals" settings={view} query={query} pageItems={journalItems} columns={columns}
      empty={<EmptyJournal>No meals recorded yet.</EmptyJournal>} renderTile={(meal) => <JournalTile>
        <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>{mealName(meal)}</Typography>
        <MealContent meal={meal} />
      </JournalTile>} />
    {meal && <EntryDetails name={mealName(meal)} onClose={() => setSelected(undefined)}><MealContent meal={meal} /></EntryDetails>}
    {adding && <MealDialog onClose={() => setAdding(false)} onSaved={() => setAdding(false)} />}
  </>
}

function durationLabel(start: string, end: string) {
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60_000)
  if (minutes === 0) return 'Less than 1 min'
  const hours = Math.floor(minutes / 60)
  return [hours > 0 && `${hours} h`, minutes % 60 > 0 && `${minutes % 60} min`].filter(Boolean).join(' ')
}

export function FoodPausesPage() {
  const view = useRecordView('food-pauses')
  const [finishing, setFinishing] = useState<FoodPause>()
  const [adding, setAdding] = useState(false)
  const query = useGetFoodPausesInfiniteQuery(undefined, { refetchOnMountOrArgChange: true })
  const columns: RecordColumn<FoodPause>[] = [
    { id: 'duration', header: 'Duration', render: ({ startedAt, endedAt }) => endedAt ? durationLabel(startedAt, endedAt) : 'In progress' },
    { id: 'start', header: 'Started', size: 180, render: ({ startedAt, timeZone }) => displayDateTime(startedAt, timeZone) },
    { id: 'end', header: 'Ended', size: 180, render: ({ endedAt, timeZone }) => endedAt && displayDateTime(endedAt, timeZone) },
    { id: 'zone', header: 'Time zone', size: 160, render: ({ timeZone }) => timeZone },
    { id: 'actions', header: 'Actions', size: 138, render: (pause) => !pause.endedAt && <Button size="small" onClick={() => setFinishing(pause)}>Finish pause</Button> },
  ]
  return <>
    <Stack direction="row" spacing={1} sx={{ mb: 2, alignItems: 'center' }}>
      <Button variant="outlined" onClick={() => setAdding(true)}>Add food pause</Button>
      <RecordViewToggle settings={view} columns={columns} />
    </Stack>
    <RecordViews section="food-pauses" label="Food pauses" settings={view} query={query} pageItems={journalItems} columns={columns}
      empty={<EmptyJournal>No food pauses recorded yet.</EmptyJournal>} renderTile={(pause) => <JournalTile>
        <Typography component="h2" variant="h6">{pause.endedAt ? durationLabel(pause.startedAt, pause.endedAt) : 'In progress'}</Typography>
        <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', columnGap: 2, rowGap: 0.5, my: 1, '& dd': { m: 0 } }}>
          <Typography component="dt" variant="body2" color="text.secondary">Started</Typography>
          <Typography component="dd" variant="body2"><time dateTime={pause.startedAt}>{displayDateTime(pause.startedAt, pause.timeZone)}</time></Typography>
          {pause.endedAt && <>
            <Typography component="dt" variant="body2" color="text.secondary">Ended</Typography>
            <Typography component="dd" variant="body2"><time dateTime={pause.endedAt}>{displayDateTime(pause.endedAt, pause.timeZone)}</time></Typography>
          </>}
        </Box>
        <Typography variant="caption" color="text.secondary">{pause.timeZone}</Typography>
        {!pause.endedAt && <Box sx={{ mt: 1 }}><Button size="small" onClick={() => setFinishing(pause)}>Finish pause</Button></Box>}
      </JournalTile>} />
    {finishing && <FoodPauseDialog record={finishing} onClose={() => setFinishing(undefined)} onSaved={() => setFinishing(undefined)} />}
    {adding && <FoodPauseDialog onClose={() => setAdding(false)} onSaved={() => setAdding(false)} />}
  </>
}

function catalogEnergy(food: FoodCatalogItem) {
  if (food.recipe) {
    return calorieLabel({
      knownKcal: food.recipe.ingredients.reduce((total, item) => total + item.calories.knownKcal, 0),
      complete: food.recipe.ingredients.every((item) => item.calories.complete),
    })
  }
  const energy = food.energy
  if (!energy) return 'Calories unknown'
  const kcal = energy.unit === 'g' ? energy.kcal * 100 / energy.amount : energy.kcal
  return `${numbers.format(kcal)} kcal per ${energy.unit === 'g' ? 100 : numbers.format(energy.amount)} ${energy.unit}`
}

function CatalogContent({ food }: { food: FoodCatalogItem }) {
  return <>
    <Typography color="text.secondary" variant="body2">{food.recipe ? 'Dish' : 'Ingredient'}{food.shared ? ' · Shared' : ''}</Typography>
    <FoodPhoto path={`/v1/food-catalog/${food.id}/photo`} name={food.name} hasPhoto={food.hasPhoto} editable={food.owned} />
    <Typography variant="body2" sx={{ mt: 1 }}>{food.recipe && `Yield ${numbers.format(food.recipe.yield.amount)} ${food.recipe.yield.unit} · `}{catalogEnergy(food)}</Typography>
    {food.recipe && <Portions portions={food.recipe.ingredients} photoPath={`/v1/food-catalog/${food.id}/ingredients`} editable={food.owned} />}
    <CatalogDetails details={food.details} editable={food.owned} id={food.id} />
  </>
}

export function FoodCatalogPage() {
  const view = useRecordView('food-catalog')
  const [scope, setScope] = useStoredPreference<CatalogScope>('food-catalog:scope', 'all')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string>()
  const catalog = useBrowseFoodCatalogInfiniteQuery({ query, scope }, { refetchOnMountOrArgChange: true })
  const food = catalog.currentData?.pages.flatMap((page) => page.items).find(({ id }) => id === selected)
  const columns: RecordColumn<FoodCatalogItem>[] = [
    { id: 'name', header: 'Name', size: 240, render: (food) => <Button size="small" onClick={() => setSelected(food.id)} sx={{ textAlign: 'left' }}>{food.name}</Button> },
    { id: 'type', header: 'Type', render: (food) => food.recipe ? 'Dish' : 'Ingredient' },
    { id: 'sharing', header: 'Shared', size: 100, render: (food) => food.shared ? 'Yes' : 'No' },
    { id: 'calories', header: 'Calories', size: 200, render: catalogEnergy },
    { id: 'images', header: 'Images', size: 210, render: (food) => food.hasPhoto &&
      <FoodPhoto path={`/v1/food-catalog/${food.id}/photo`} name={food.name} hasPhoto editable={false} maxThumbnails={3} thumbnailSize={52} /> },
  ]
  return <>
    <Stack spacing={1.5} sx={{ mb: 2 }}>
      <Stack component="form" direction="row" spacing={1} onSubmit={(event) => {
        event.preventDefault()
        setQuery(search.trim())
      }}>
        <TextField fullWidth size="small" type="search" label="Find dishes or ingredients" value={search} onChange={(event) => setSearch(event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
        <Button type="submit" variant="outlined">Search</Button>
      </Stack>
      <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <ToggleButtonGroup exclusive size="small" value={scope} aria-label="Catalog scope"
          onChange={(_event, value: CatalogScope | null) => { if (value) setScope(value) }}>
          <ToggleButton value="all">All products</ToggleButton>
          <ToggleButton value="shared">Shared</ToggleButton>
          <ToggleButton value="mine">My products</ToggleButton>
        </ToggleButtonGroup>
        <RecordViewToggle settings={view} columns={columns} />
      </Stack>
    </Stack>
    <RecordViews section="food-catalog" label="Food catalog" settings={view} query={catalog} filterKey={JSON.stringify([scope, query])}
      pageItems={journalItems} columns={columns}
      empty={<EmptyJournal>{query ? 'No matching dishes or ingredients.' : 'The food catalog is empty.'}</EmptyJournal>} renderTile={(food) => <JournalTile>
        <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>{food.name}</Typography>
        <CatalogContent food={food} />
      </JournalTile>} />
    {food && <EntryDetails name={food.name} onClose={() => setSelected(undefined)}><CatalogContent food={food} /></EntryDetails>}
  </>
}

function WeighInChart({ source }: { source?: WeighIn['source'] }) {
  const [interval, setInterval] = useChartInterval('weigh-ins')
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  const { currentData, isError, refetch } = useGetWeighInStatisticsQuery({ source, interval, timeZone }, {
    refetchOnMountOrArgChange: true, pollingInterval: 30_000, skipPollingIfUnfocused: true, refetchOnFocus: true,
  })
  const series = useMemo(() => currentData && [{
    label: 'Average weight', unit: 'kg',
    buckets: currentData.items.map(({ start, weightKg }) => ({ start, value: weightKg })),
  }], [currentData])

  return <CalendarChartPanel label="Weight history" interval={interval} setInterval={setInterval}
    series={series} empty="No weigh-ins recorded for this source." error={isError} retry={refetch} />
}

function sourceLabel(source: WeighIn['source']) {
  if (source === 'manual') return 'Manual'
  return mockMode ? 'Home Assistant (simulated)' : 'Home Assistant'
}

export function WeighInsPage() {
  const view = useRecordView('weigh-ins')
  const [dialog, setDialog] = useState<{ record?: WeighIn; editMeasurement?: boolean } | null>(null)
  const [deleting, setDeleting] = useState<WeighIn>()
  const [deleteWeighIn, deletion] = useDeleteWeighInMutation()
  const [source, setSource] = useStoredPreference<'all' | WeighIn['source']>('weigh-ins:source', 'all')
  const query = useGetWeighInsInfiniteQuery({ source: source === 'all' ? undefined : source }, {
    refetchOnMountOrArgChange: true, pollingInterval: 30_000, skipPollingIfUnfocused: true, refetchOnFocus: true,
  })

  async function confirmDelete(record: WeighIn) {
    try {
      await deleteWeighIn(record.id).unwrap()
      setDeleting(undefined)
    } catch {
      // Keep the dialog open so the user can retry.
    }
  }

  function actions(record: WeighIn) {
    return <Stack sx={{ alignItems: 'flex-start' }}>
      {record.source === 'manual' && <Button size="small" onClick={() => setDialog({ record, editMeasurement: true })}>Edit measurement</Button>}
      <Button size="small" onClick={() => setDialog({ record })}>{record.comment ? 'Edit comment' : 'Add comment'}</Button>
      {record.source === 'manual' && <Button size="small" onClick={() => {
        deletion.reset()
        setDeleting(record)
      }}>Delete</Button>}
    </Stack>
  }

  const columns: RecordColumn<WeighIn>[] = [
    { id: 'weight', header: 'Weight', size: 110, render: ({ weightKg }) => `${numbers.format(weightKg)} kg` },
    { id: 'date', header: 'Measured at', size: 180, render: ({ measuredAt }) => displayDateTime(measuredAt) },
    { id: 'source', header: 'Source', size: 150, render: ({ source }) => sourceLabel(source) },
    { id: 'comment', header: 'Comment', size: 250, render: ({ comment }) => <Box sx={{ whiteSpace: 'pre-wrap' }}>{comment}</Box> },
    { id: 'actions', header: 'Actions', size: 180, render: actions },
  ]

  return <>
    <Stack direction="row" sx={{ mb: 2, alignItems: 'center', justifyContent: 'space-between', gap: 0.5 }}>
      <Button variant="contained" size="small" onClick={() => setDialog({})} sx={{
        height: recordControlHeight, minHeight: 0, minWidth: 0, flexShrink: 0, whiteSpace: 'nowrap',
        px: { xs: 0.75, sm: 1.5 }, fontSize: { xs: '0.625rem', sm: '0.8125rem' },
      }}>Add weigh-in</Button>
      <Stack direction="row" sx={{ alignItems: 'center', ml: 'auto', gap: '6px', '@media (min-width: 390px)': { gap: '32px' } }}>
        <ToggleButtonGroup exclusive size="small" value={source} aria-label="Weigh-in source"
          onChange={(_event, value: typeof source | null) => { if (value) setSource(value) }}
          sx={{ '& .MuiToggleButton-root': {
            height: recordControlHeight, px: { xs: 0.5, sm: 1 }, whiteSpace: 'nowrap',
            fontSize: { xs: '0.625rem', sm: '0.8125rem' },
          } }}>
          <ToggleButton value="all">All</ToggleButton>
          <ToggleButton value="manual">Manual</ToggleButton>
          <ToggleButton value="home_assistant" aria-label="Home Assistant" title="Home Assistant">
            <Box component="span" sx={{ '@media (max-width: 374px)': { display: 'none' } }}>Home Assistant</Box>
            <Box component="span" sx={{ '@media (min-width: 375px)': { display: 'none' } }}>HA</Box>
          </ToggleButton>
        </ToggleButtonGroup>
        <RecordViewToggle settings={view} columns={columns} />
      </Stack>
    </Stack>
    <ChartRecordsLayout section="weigh-ins" chart={<WeighInChart source={source === 'all' ? undefined : source} />}>
      <RecordViews fill section="weigh-ins" label="Weigh-ins" settings={view} query={query} pageItems={journalItems}
        columns={columns} filterKey={source} empty={<EmptyJournal>No weigh-ins recorded yet.</EmptyJournal>}
        renderTile={(record) => <JournalTile>
          <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <Box>
              <Typography component="h2" variant="h6">{numbers.format(record.weightKg)} kg</Typography>
              <Typography variant="body2" color="text.secondary">
                <time dateTime={record.measuredAt}>{displayDateTime(record.measuredAt)}</time> · {sourceLabel(record.source)}
              </Typography>
            </Box>
            {actions(record)}
          </Stack>
          {record.comment && <Typography sx={{ mt: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{record.comment}</Typography>}
        </JournalTile>}
      />
    </ChartRecordsLayout>
    {dialog && <WeighInDialog {...dialog} onClose={() => setDialog(null)} onSaved={() => setDialog(null)} />}
    {deleting && <Dialog open onClose={deletion.isLoading ? undefined : () => setDeleting(undefined)} aria-labelledby="delete-weigh-in-title">
      <DialogTitle id="delete-weigh-in-title">Delete weigh-in?</DialogTitle>
      <DialogContent>
        <Typography>{numbers.format(deleting.weightKg)} kg · {displayDateTime(deleting.measuredAt)}</Typography>
        {deletion.isError && <Alert severity="error" sx={{ mt: 1 }}>The weigh-in could not be deleted.</Alert>}
      </DialogContent>
      <DialogActions>
        <Button autoFocus disabled={deletion.isLoading} onClick={() => setDeleting(undefined)}>Cancel</Button>
        <Button color="error" disabled={deletion.isLoading} onClick={() => void confirmDelete(deleting)}>Delete weigh-in</Button>
      </DialogActions>
    </Dialog>}
  </>
}
