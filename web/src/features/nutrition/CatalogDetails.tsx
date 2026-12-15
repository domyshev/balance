import { useState, type FormEvent } from 'react'
import { Box, Button, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material'

import { useSaveCatalogDetailsMutation, type CatalogDetails as Details } from '../../api/healthApi'
import { JournalDialog } from './JournalDialogs'

type Nutrient = NonNullable<Details['nutrientsPer100g']>[number]
type Draft = Omit<Nutrient, 'amount'> & { amount: string; id: number }
const units: Nutrient['unit'][] = ['g', 'mg', 'µg', 'IU', 'kcal']
const numbers = new Intl.NumberFormat(undefined, { maximumFractionDigits: 4 })

export function CatalogDetails({ details, editable, id }: { details?: Details; editable: boolean; id: string }) {
  const [editing, setEditing] = useState(false)
  const nutrients = details?.nutrientsPer100g ?? []
  return <Stack spacing={0.75} sx={{ mt: 1.5, alignItems: 'flex-start' }}>
    {nutrients.length > 0 && <>
      <Typography variant="body2" sx={{ fontWeight: 700 }}>Nutrition per 100 g</Typography>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) max-content', gap: '0.25rem 1rem', m: 0, '& dd': { m: 0 }, overflowWrap: 'anywhere' }}>
        {nutrients.map((row, index) => <Box key={index} sx={{ display: 'contents' }}>
          <Typography component="dt" variant="body2">{row.name}</Typography>
          <Typography component="dd" variant="body2">{row.lessThan && '< '}{numbers.format(row.amount)} {row.unit}</Typography>
        </Box>)}
      </Box>
    </>}
    {details?.ingredients && <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
      <strong>Ingredients</strong> {details.ingredients}
    </Typography>}
    {Boolean(details?.additives?.length) && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
      <strong>Additives</strong> {details?.additives?.join(', ')}
    </Typography>}
    {editable && <Button size="small" onClick={() => setEditing(true)}>Edit nutrition and ingredients</Button>}
    {editing && <DetailsDialog id={id} details={details} onClose={() => setEditing(false)} />}
  </Stack>
}

function DetailsDialog({ id, details, onClose }: { id: string; details?: Details; onClose: () => void }) {
  const [rows, setRows] = useState<Draft[]>(() => details?.nutrientsPer100g?.length
    ? details.nutrientsPer100g.map((row, index) => ({ ...row, amount: String(row.amount), id: index }))
    : ['Fat', 'Carbohydrates', 'Protein'].map((name, id) => ({ name, amount: '', unit: 'g', id })))
  const [nextId, setNextId] = useState(rows.length)
  const [ingredients, setIngredients] = useState(details?.ingredients ?? '')
  const [additives, setAdditives] = useState(details?.additives?.join('\n') ?? '')
  const [save, state] = useSaveCatalogDetailsMutation()
  const enteredRows = rows.filter((row) => row.amount.trim() !== '')
  const additiveList = additives.split('\n').map((value) => value.trim()).filter(Boolean)
  const ready = enteredRows.every((row) => row.name.trim() && Number(row.amount) >= 0)
    && additiveList.length <= 40 && additiveList.every((value) => Array.from(value).length <= 100)

  function setRow(id: number, patch: Partial<Draft>) {
    setRows((current) => current.map((row) => row.id === id ? { ...row, ...patch } : row))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!ready || state.isLoading) return
    const nutrientsPer100g = enteredRows.map(({ name, amount, unit, lessThan }) => ({ name: name.trim(), amount: Number(amount), unit, lessThan }))
    const result = await save({ id, details: { nutrientsPer100g, ingredients, additives: additiveList } })
    if (!('error' in result)) onClose()
  }

  return <JournalDialog title="Nutrition and ingredients" onClose={onClose} onSubmit={(event) => void submit(event)}
    saving={state.isLoading} ready={ready} error={state.error && ('data' in state.error ? state.error.data.message : 'Could not save product details.')}>
    <Typography variant="body2" color="text.secondary">Enter amounts per 100 g. Leave unknown amounts blank.</Typography>
    {rows.map((row, index) => <Stack key={row.id} spacing={1} sx={{ pb: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
      <TextField size="small" label={`Nutrient ${index + 1}`} value={row.name} onChange={(event) => setRow(row.id, { name: event.target.value })} slotProps={{ htmlInput: { maxLength: 100 } }} />
      <Stack direction="row" spacing={1}>
        <TextField size="small" label="Amount" type="number" value={row.amount} onChange={(event) => setRow(row.id, { amount: event.target.value })} fullWidth
          slotProps={{ htmlInput: { min: 0, max: row.unit === 'g' ? 100 : 1000000000, step: 'any' } }} />
        <TextField select size="small" label="Unit" value={row.unit} onChange={(event) => setRow(row.id, { unit: event.target.value as Nutrient['unit'] })} sx={{ minWidth: 75 }}>
          {units.map((unit) => <MenuItem key={unit} value={unit}>{unit}</MenuItem>)}
        </TextField>
      </Stack>
      <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
        <FormControlLabel label="Less than" control={<Checkbox checked={Boolean(row.lessThan)} onChange={(event) => setRow(row.id, { lessThan: event.target.checked })} />} />
        <Button size="small" onClick={() => setRows((current) => current.filter((entry) => entry.id !== row.id))}>Remove</Button>
      </Stack>
    </Stack>)}
    {rows.length < 40 && <Button onClick={() => {
      setRows((current) => [...current, { name: '', amount: '', unit: 'mg', id: nextId }])
      setNextId(nextId + 1)
    }}>Add nutrient</Button>}
    <TextField label="Ingredients" value={ingredients} multiline minRows={2} onChange={(event) => setIngredients(event.target.value)} slotProps={{ htmlInput: { maxLength: 4000 } }} />
    <TextField label="Additives" helperText="One additive or E number per line." value={additives} multiline minRows={2} onChange={(event) => setAdditives(event.target.value)} />
  </JournalDialog>
}
