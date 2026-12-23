import { formatDateTime } from '../../dateFormat'
import { useEffect, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogContent, DialogTitle, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material'
import CloseRounded from '@mui/icons-material/CloseRounded'
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded'
import { apiRequest } from '../../api/client'
import sweetIllustration from '../../assets/sweet-comic.png'
import { ImageChoice } from './ImageChoice'
import { sweets, type SweetId } from './sweets'

type Note = { id: string; note: string; createdAt: string }
type Draft = { step: 'intro' | 'sweets' | 'confirm'; selectedId: SweetId | null; calories: string }
const emptyDraft: Draft = { step: 'intro', selectedId: null, calories: '' }

function readDraft(key: string): Draft {
  try {
    const raw = sessionStorage.getItem(key)
    if (!raw) return emptyDraft
    const value = JSON.parse(raw) as Partial<Draft>
    const selected = sweets.find((sweet) => sweet.id === value.selectedId)
    const step = value.step === 'sweets' || (value.step === 'confirm' && selected) ? value.step : 'intro'
    return { step, selectedId: selected?.id ?? null, calories: typeof value.calories === 'string' ? value.calories : '' }
  } catch {
    return emptyDraft
  }
}

export function Help({ userId, statisticsOpen, onCloseStatistics }: {
  userId: string
  statisticsOpen: boolean
  onCloseStatistics: () => void
}) {
  const draftKey = `health:life-situations:${userId}`
  const [life, setLife] = useState(false)
  const [draft, setDraft] = useState<Draft>(() => readDraft(draftKey))
  const selected = sweets.find((sweet) => sweet.id === draft.selectedId)
  const { calories } = draft
  const invalidCalories = calories !== '' && (!Number.isFinite(Number(calories)) || Number(calories) < 0)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [items, setItems] = useState<Note[]>([])
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    try {
      if (draft.step === 'intro' && draft.selectedId === null && draft.calories === '') sessionStorage.removeItem(draftKey)
      else sessionStorage.setItem(draftKey, JSON.stringify(draft))
    } catch {
      // The choice remains available in memory if browser storage is unavailable.
    }
  }, [draft, draftKey])

  useEffect(() => {
    if (!statisticsOpen || life) return
    let active = true
    setLoadError(false)
    setLoading(true)
    apiRequest<{ items: Note[] }>('/v1/help-notes').then((data) => { if (active) setItems(data.items) }).catch(() => { if (active) setLoadError(true) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [statisticsOpen, life])

  function close() {
    if (saving) return
    setLife(false)
    setError('')
    onCloseStatistics()
  }

  async function save() {
    if (!selected || saving || invalidCalories) return
    setSaving(true)
    setError('')
    try {
      await apiRequest<Note>('/v1/help-notes', { method: 'POST', body: JSON.stringify({ note: `Wanted to eat: ${selected.label}${calories === '' ? '' : ` · ${Number(calories)} kcal`}` }) })
      setDraft(emptyDraft)
      setLife(false)
    } catch { setError('Could not save your note. Please try again.') }
    finally { setSaving(false) }
  }

  return <Dialog fullWidth maxWidth="sm" open={statisticsOpen} onClose={close} aria-labelledby="help-title">
    <DialogTitle id="help-title" sx={{ pr: 7 }}>
      {life && <IconButton className="quiet-red-action" aria-label="Back to help statistics" disabled={saving} onClick={() => { setLife(false); setError('') }} sx={{ mr: 1 }}><ArrowBackRounded /></IconButton>}
      {life ? 'Life situations' : 'Help statistics'}
      <IconButton className="quiet-red-action" aria-label={life ? 'Close life situations' : 'Close help statistics'} disabled={saving} onClick={close} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseRounded /></IconButton>
    </DialogTitle>
    <DialogContent>
      {life ? <Stack spacing={2}>
        {draft.step !== 'intro' && <Box>
          <Tooltip title="Back" arrow><IconButton className="quiet-red-action" aria-label="Back" disabled={saving} onClick={() => setDraft((value) => ({ ...value, step: value.step === 'confirm' ? 'sweets' : 'intro' }))}><ArrowBackRounded /></IconButton></Tooltip>
        </Box>}
        {draft.step === 'intro' && <Box sx={{ display: 'flex', justifyContent: 'center' }}>
          <ImageChoice large label="I want to eat something sweet" src={sweetIllustration} onChoose={() => setDraft((value) => ({ ...value, step: 'sweets' }))} />
        </Box>}
        {draft.step === 'sweets' && <Box role="group" aria-label="Choose a sweet" sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
          {sweets.map((sweet) => <ImageChoice key={sweet.id} label={sweet.label} src={sweet.image} onChoose={() => setDraft((value) => ({ ...value, selectedId: sweet.id, step: 'confirm' }))} />)}
        </Box>}
        {draft.step === 'confirm' && <Stack spacing={2} sx={{ alignItems: 'center' }}>
          <TextField label="Calories (optional)" type="number" value={calories} onChange={(event) => setDraft((value) => ({ ...value, calories: event.target.value }))} error={invalidCalories} slotProps={{ htmlInput: { min: 0, step: 'any', inputMode: 'decimal' } }} />
          <Button variant="contained" disabled={!selected || saving || invalidCalories} onClick={() => void save()}>Save</Button>
        </Stack>}
        {error && <Alert severity="error">{error}</Alert>}
      </Stack> : <Stack spacing={2}>
        <Box><Button variant="outlined" onClick={() => setLife(true)}>Life situations</Button></Box>
        {loading ? <Typography color="text.secondary">Loading notes…</Typography> : loadError ? <Alert severity="error">Could not load your notes. Close and reopen to try again.</Alert> : items.length === 0 ? <Typography color="text.secondary">No notes yet.</Typography> : items.map((item) => <Box key={item.id} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
          <Typography variant="caption" color="text.secondary">{formatDateTime(new Date(item.createdAt))} · UTC {formatDateTime(new Date(item.createdAt), 'UTC')}</Typography>
          <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', mt: 1 }}>{item.note}</Typography>
        </Box>)}
      </Stack>}
    </DialogContent>
  </Dialog>
}
