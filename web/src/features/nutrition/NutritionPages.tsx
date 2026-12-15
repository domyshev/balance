import { useState, type ReactNode } from 'react'
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'

import { useGetFoodCatalogQuery, useGetFoodPausesQuery, useGetMealsQuery, useGetWeighInsQuery, type CatalogScope, type FoodPause, type FoodPortion, type WeighIn } from '../../api/healthApi'
import { CatalogDetails } from './CatalogDetails'
import { FoodPhoto } from './FoodPhoto'
import { FoodPauseDialog, WeighInDialog } from './JournalDialogs'
import { displayDateTime } from './time'

const pageSize = 20

function JournalList<T extends { id: string }>({ items, renderItem, emptyMessage, loading, failed, retry, page, setPage }: {
  items?: T[]
  renderItem: (item: T) => ReactNode
  emptyMessage: string
  loading: boolean
  failed: boolean
  retry: () => void
  page: number
  setPage: (page: number) => void
}) {
  return <Stack spacing={2} sx={{ maxWidth: 760, mx: 'auto', pb: 8 }} aria-busy={loading}>
    {failed && <Alert severity="error" action={<Button onClick={retry}>Retry</Button>}>Could not load this list.</Alert>}
    {!items && loading && <CircularProgress size={26} aria-label="Loading entries" />}
    {!failed && items?.length === 0 && <Typography color="text.secondary">{emptyMessage}</Typography>}
    {items && items.length > 0 && <Stack component="ul" spacing={1.5} sx={{ p: 0, m: 0, listStyle: 'none' }}>
      {items.slice(0, pageSize).map((item) => <Card component="li" variant="outlined" key={item.id}>
        <CardContent>{renderItem(item)}</CardContent>
      </Card>)}
    </Stack>}
    {(page > 0 || (items?.length ?? 0) > pageSize) && <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
      <Button disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</Button>
      <Typography variant="body2">Page {page + 1}</Typography>
      <Button disabled={(items?.length ?? 0) <= pageSize || loading} onClick={() => setPage(page + 1)}>Next</Button>
    </Stack>}
  </Stack>
}

const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

function calorieLabel(calories: FoodPortion['calories']) {
  if (calories.complete) return `${numbers.format(calories.knownKcal)} kcal`
  return calories.knownKcal > 0 ? `${numbers.format(calories.knownKcal)} kcal known` : 'Calories unknown'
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

export function MealsPage() {
  const [page, setPage] = useState(0)
  const { currentData, isFetching, isError, refetch } = useGetMealsQuery({ limit: pageSize + 1, offset: page * pageSize }, { refetchOnMountOrArgChange: true })
  return <JournalList items={currentData?.items} emptyMessage="No meals recorded yet." loading={isFetching} failed={isError}
    retry={() => void refetch()} page={page} setPage={setPage} renderItem={(meal) => <>
      <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>{meal.name || meal.items.map((item) => item.food.name).join(', ') || 'Meal'}</Typography>
      <Typography variant="body2" color="text.secondary"><time dateTime={meal.eatenAt}>{displayDateTime(meal.eatenAt)}</time></Typography>
      <Typography sx={{ mt: 1, fontWeight: 700 }}>{calorieLabel(meal.calories)}</Typography>
      <FoodPhoto path={`/v1/meals/${meal.id}/photo`} name={meal.name || 'Meal'} hasPhoto={meal.hasPhoto} editable />
      <Portions portions={meal.items} photoPath={`/v1/meals/${meal.id}/items`} editable />
    </>}
  />
}

function durationLabel(start: string, end: string) {
  const minutes = Math.floor((Date.parse(end) - Date.parse(start)) / 60_000)
  if (minutes === 0) return 'Less than 1 min'
  const hours = Math.floor(minutes / 60)
  return [hours > 0 && `${hours} h`, minutes % 60 > 0 && `${minutes % 60} min`].filter(Boolean).join(' ')
}

export function FoodPausesPage() {
  const [page, setPage] = useState(0)
  const [finishing, setFinishing] = useState<FoodPause>()
  const { currentData, isFetching, isError, refetch } = useGetFoodPausesQuery({ limit: pageSize + 1, offset: page * pageSize }, { refetchOnMountOrArgChange: true })
  return <><JournalList items={currentData?.items} emptyMessage="No food pauses recorded yet." loading={isFetching} failed={isError}
    retry={() => void refetch()} page={page} setPage={setPage} renderItem={(pause) => <>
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
    </>}
  />
  {finishing && <FoodPauseDialog record={finishing} onClose={() => setFinishing(undefined)} onSaved={() => setFinishing(undefined)} />}
  </>
}

export function FoodCatalogPage() {
  const [page, setPage] = useState(0)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<CatalogScope>('all')
  const { currentData, isFetching, isError, refetch } = useGetFoodCatalogQuery({ limit: pageSize + 1, offset: page * pageSize, query, scope }, { refetchOnMountOrArgChange: true })
  return <>
    <Stack spacing={1.5} sx={{ maxWidth: 760, mx: 'auto', mb: 2 }}>
      <Stack component="form" direction="row" spacing={1} onSubmit={(event) => {
        event.preventDefault()
        setPage(0)
        setQuery(search.trim())
      }}>
        <TextField fullWidth size="small" type="search" label="Find dishes or ingredients" value={search} onChange={(event) => setSearch(event.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
        <Button type="submit" variant="outlined">Search</Button>
      </Stack>
      <ToggleButtonGroup exclusive size="small" value={scope} aria-label="Catalog scope"
        onChange={(_event, value: CatalogScope | null) => { if (value) { setScope(value); setPage(0) } }}>
        <ToggleButton value="all">All products</ToggleButton>
        <ToggleButton value="shared">Shared</ToggleButton>
        <ToggleButton value="mine">My products</ToggleButton>
      </ToggleButtonGroup>
    </Stack>
    <JournalList items={currentData?.items} emptyMessage={query ? 'No matching dishes or ingredients.' : 'The food catalog is empty.'}
      loading={isFetching} failed={isError} retry={() => void refetch()} page={page} setPage={setPage} renderItem={(food) => <>
        <Typography component="h2" variant="h6" sx={{ overflowWrap: 'anywhere' }}>{food.name}</Typography>
        <Typography color="text.secondary" variant="body2">{food.recipe ? 'Dish' : 'Ingredient'}{food.shared ? ' · Shared' : ''}</Typography>
        <FoodPhoto path={`/v1/food-catalog/${food.id}/photo`} name={food.name} hasPhoto={food.hasPhoto} editable={food.owned} />
        {food.recipe ? <>
          <Typography variant="body2" sx={{ mt: 1 }}>Yield {numbers.format(food.recipe.yield.amount)} {food.recipe.yield.unit} · {calorieLabel({
            knownKcal: food.recipe.ingredients.reduce((total, item) => total + item.calories.knownKcal, 0),
            complete: food.recipe.ingredients.every((item) => item.calories.complete),
          })}</Typography>
          <Portions portions={food.recipe.ingredients} photoPath={`/v1/food-catalog/${food.id}/ingredients`} editable={food.owned} />
        </> : <Typography variant="body2" sx={{ mt: 1 }}>
          {food.energy ? `${numbers.format(food.energy.unit === 'g' ? food.energy.kcal * 100 / food.energy.amount : food.energy.kcal)} kcal per ${food.energy.unit === 'g' ? 100 : numbers.format(food.energy.amount)} ${food.energy.unit}` : 'Calories unknown'}
        </Typography>}
        <CatalogDetails details={food.details} editable={food.owned} id={food.id} />
      </>}
    />
  </>
}

export function WeighInsPage() {
  const [page, setPage] = useState(0)
  const [dialog, setDialog] = useState<{ record?: WeighIn; editMeasurement?: boolean } | null>(null)
  const [source, setSource] = useState<'all' | WeighIn['source']>('all')
  const { currentData, isFetching, isError, refetch } = useGetWeighInsQuery({ limit: pageSize + 1, offset: page * pageSize, source: source === 'all' ? undefined : source }, { refetchOnMountOrArgChange: true })

  return <>
    <Stack spacing={1.5} sx={{ maxWidth: 760, mx: 'auto', mb: 2, alignItems: 'flex-start' }}>
      <Button variant="contained" onClick={() => setDialog({})}>Add weigh-in</Button>
      <ToggleButtonGroup exclusive size="small" value={source} aria-label="Weigh-in source"
        onChange={(_event, value: typeof source | null) => { if (value) { setSource(value); setPage(0) } }}>
        <ToggleButton value="all">All</ToggleButton>
        <ToggleButton value="manual">Manual</ToggleButton>
        <ToggleButton value="home_assistant">Home Assistant</ToggleButton>
      </ToggleButtonGroup>
    </Stack>
    <JournalList items={currentData?.items} emptyMessage="No weigh-ins recorded yet." loading={isFetching} failed={isError}
      retry={() => void refetch()} page={page} setPage={setPage} renderItem={(record) => <>
        <Stack direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <Box>
            <Typography component="h2" variant="h6">{numbers.format(record.weightKg)} kg</Typography>
            <Typography variant="body2" color="text.secondary">
              <time dateTime={record.measuredAt}>{displayDateTime(record.measuredAt)}</time>
               · {record.source === 'home_assistant' ? 'Home Assistant' : 'Manual'}
            </Typography>
          </Box>
          <Stack sx={{ alignItems: 'flex-end' }}>
            {record.source === 'manual' && <Button size="small" onClick={() => setDialog({ record, editMeasurement: true })}>Edit measurement</Button>}
            <Button size="small" onClick={() => setDialog({ record })}>{record.comment ? 'Edit comment' : 'Add comment'}</Button>
          </Stack>
        </Stack>
        {record.comment && <Typography sx={{ mt: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{record.comment}</Typography>}
      </>}
    />
    {dialog && <WeighInDialog {...dialog} onClose={() => setDialog(null)} onSaved={() => {
      if (!dialog.record || dialog.editMeasurement) setPage(0)
      setDialog(null)
    }} />}
  </>
}
