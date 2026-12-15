import { useEffect, useRef, useState } from 'react'
import { Alert, Box, Button, ClickAwayListener, Dialog, DialogContent, DialogTitle, Divider, IconButton, List, ListItemButton, ListItemIcon, ListItemText, Paper, Popper, Stack, TextField, Tooltip, Typography, useMediaQuery } from '@mui/material'
import CloseRounded from '@mui/icons-material/CloseRounded'
import RestaurantRounded from '@mui/icons-material/RestaurantRounded'
import HourglassEmptyRounded from '@mui/icons-material/HourglassEmptyRounded'
import SelfImprovementRounded from '@mui/icons-material/SelfImprovementRounded'
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded'
import { apiRequest } from '../../api/client'
import sweetIllustration from '../../assets/sweet-comic.png'
import { ImageChoice } from './ImageChoice'
import { sweets, type SweetId } from './sweets'

type Note = { id: string; note: string; createdAt: string }
type Position = { x: number; y: number }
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

const clamp = (p: Position, size: number): Position => ({ x: Math.max(0, Math.min(p.x, window.innerWidth - size)), y: Math.max(0, Math.min(p.y, window.innerHeight - size)) })

export function Help({ userId, statisticsOpen, onCloseStatistics, onAddMeal, onAddFoodPause }: {
  userId: string
  statisticsOpen: boolean
  onCloseStatistics: () => void
  onAddMeal: () => void
  onAddFoodPause: () => void
}) {
  const size = useMediaQuery('(min-width:600px)') ? 46 : 56
  const draftKey = `health:life-situations:${userId}`
  const [position, setPosition] = useState<Position | null>(null)
  const [panel, setPanel] = useState<'actions' | 'life' | null>(null)
  const open = panel !== null
  const [draft, setDraft] = useState<Draft>(() => readDraft(draftKey))
  const selected = sweets.find((sweet) => sweet.id === draft.selectedId)
  const { calories } = draft
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [items, setItems] = useState<Note[]>([])
  const [loadError, setLoadError] = useState(false)
  const [loading, setLoading] = useState(false)
  const [arrow, setArrow] = useState<HTMLSpanElement | null>(null)
  const fabRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const drag = useRef<{ startX: number; startY: number; x: number; y: number; moved: boolean } | null>(null)
  const suppressClick = useRef(false)

  useEffect(() => {
    try {
      if (draft.step === 'intro' && draft.selectedId === null && draft.calories === '') sessionStorage.removeItem(draftKey)
      else sessionStorage.setItem(draftKey, JSON.stringify(draft))
    } catch {
      // The choice remains available in memory if browser storage is unavailable.
    }
  }, [draft, draftKey])

  useEffect(() => {
    if (panel) popoverRef.current?.focus()
  }, [panel])

  useEffect(() => {
    const resize = () => setPosition((p) => p ? clamp(p, size) : null)
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [size])
  useEffect(() => {
    if (!statisticsOpen) return
    let active = true
    setLoadError(false)
    setLoading(true)
    apiRequest<{ items: Note[] }>('/v1/help-notes').then((data) => { if (active) setItems(data.items) }).catch(() => { if (active) setLoadError(true) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [statisticsOpen])

  async function save() {
    if (!selected || saving || (calories !== '' && (!Number.isFinite(Number(calories)) || Number(calories) < 0))) return
    setSaving(true); setError('')
    try {
      await apiRequest<Note>('/v1/help-notes', { method: 'POST', body: JSON.stringify({ note: `Wanted to eat: ${selected.label}${calories === '' ? '' : ` · ${Number(calories)} kcal`}` }) })
      setDraft(emptyDraft); setPanel(null); fabRef.current?.focus()
    } catch { setError('Could not save your note. Please try again.') }
    finally { setSaving(false) }
  }
  return <>
    <Box component="button" ref={fabRef} type="button" aria-label="Quick actions. Drag to move" aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? 'quick-actions-popover' : undefined} onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { startX: e.clientX, startY: e.clientY, x: e.currentTarget.getBoundingClientRect().left, y: e.currentTarget.getBoundingClientRect().top, moved: false } }}
      onPointerMove={(e) => { const d = drag.current; if (!d) return; const dx = e.clientX - d.startX; const dy = e.clientY - d.startY; if (Math.hypot(dx, dy) > 5) d.moved = true; if (d.moved) setPosition(clamp({ x: d.x + dx, y: d.y + dy }, size)) }}
      onPointerUp={() => { suppressClick.current = drag.current?.moved ?? false; drag.current = null }} onPointerCancel={() => { drag.current = null }}
      onClick={() => { if (suppressClick.current) { suppressClick.current = false; return }; if (!saving) { setError(''); setPanel((value) => value ? null : 'actions') } }}
      onKeyDown={(e) => { const offsets: Record<string, Position> = { ArrowLeft: { x: -20, y: 0 }, ArrowRight: { x: 20, y: 0 }, ArrowUp: { x: 0, y: -20 }, ArrowDown: { x: 0, y: 20 } }; const offset = offsets[e.key]; if (offset) { e.preventDefault(); const rect = e.currentTarget.getBoundingClientRect(); setPosition((p) => { return clamp({ x: (p?.x ?? rect.left) + offset.x, y: (p?.y ?? rect.top) + offset.y }, size) }) } }}
      sx={{ position: 'fixed', ...(position ? { left: position.x, top: position.y } : { right: 16, bottom: 16, '@supports (-webkit-touch-callout: none)': { '@media (max-width: 599.95px)': { 'html:not([data-platform="ios"]) &': { bottom: 0 } } } }), width: size, height: size, display: 'grid', placeItems: 'center', p: 0, border: 0, borderRadius: 2, bgcolor: 'transparent', zIndex: 1200, cursor: 'grab', touchAction: 'none', '&:active': { cursor: 'grabbing' }, '&:focus-visible': { outline: '2px solid #a87de8', outlineOffset: 2 }, '&:hover .quick-plus': { filter: 'brightness(1.13) drop-shadow(0 3px 4px rgba(67, 25, 115, .45))' } }}>
      <Box className="quick-plus" aria-hidden="true" sx={{ width: '76%', height: '76%', display: 'grid', placeItems: 'stretch', filter: 'drop-shadow(0 3px 4px rgba(67, 25, 115, .45))', pointerEvents: 'none' }}>
        <Box sx={{
          background: 'linear-gradient(145deg, #f3deff 5%, #ac78ef 34%, #8b50d0 50%, #622d98 76%, #a67bea)',
          clipPath: 'polygon(40% 0, 60% 0, 65% 5%, 65% 35%, 95% 35%, 100% 40%, 100% 60%, 95% 65%, 65% 65%, 65% 95%, 60% 100%, 40% 100%, 35% 95%, 35% 65%, 5% 65%, 0 60%, 0 40%, 5% 35%, 35% 35%, 35% 5%)',
        }} />
      </Box>
    </Box>
    <Popper role="presentation" open={open} anchorEl={fabRef.current} placement="top-end" modifiers={[{ name: 'offset', options: { offset: [0, 12] } }, { name: 'arrow', options: { element: arrow, padding: 12 } }, { name: 'preventOverflow', options: { padding: 8 } }]} sx={{ zIndex: 1300, '&[data-popper-placement^="top"] .help-arrow': { bottom: -7 }, '&[data-popper-placement^="bottom"] .help-arrow': { top: -7 } }}>
      <ClickAwayListener onClickAway={(event) => { if (!saving && !fabRef.current?.contains(event.target as Node)) setPanel(null) }}>
        <Paper id="quick-actions-popover" ref={popoverRef} role="dialog" aria-labelledby="quick-actions-title" tabIndex={-1} elevation={12} onKeyDown={(event) => { if (event.key === 'Escape' && !saving) { event.stopPropagation(); setPanel(null); fabRef.current?.focus() } }} sx={{ position: 'relative', width: 'min(360px, calc(100vw - 16px))', outline: 'none', backgroundImage: 'none', border: '1px solid', borderColor: 'divider' }}>
          <Box component="span" ref={setArrow} className="help-arrow" aria-hidden="true" sx={{ position: 'absolute', width: 14, height: 14, bgcolor: 'background.paper', border: '1px solid', borderColor: 'divider', transform: 'rotate(45deg)', pointerEvents: 'none' }} />
          <Box sx={{ position: 'relative', borderRadius: 'inherit', bgcolor: 'background.paper', maxHeight: 'min(680px, calc(100dvh - 88px))', overflowY: 'auto' }}>
            <DialogTitle sx={{ px: 2, py: 1 }}>
              {panel === 'life' && <IconButton className="quiet-red-action" aria-label="Back to quick actions" disabled={saving} onClick={() => setPanel('actions')} sx={{ mr: 1 }}><ArrowBackRounded /></IconButton>}
              <Box component="span" id="quick-actions-title">{panel === 'actions' ? 'Quick actions' : 'Life situations'}</Box>
            </DialogTitle>
            <Divider />
            {panel === 'actions' ? <List component="div" disablePadding>
              <ListItemButton component="button" type="button" sx={{ width: '100%' }} onClick={() => { fabRef.current?.focus(); setPanel(null); onAddMeal() }}>
                <ListItemIcon><RestaurantRounded /></ListItemIcon><ListItemText>Add meal</ListItemText>
              </ListItemButton>
              <ListItemButton component="button" type="button" sx={{ width: '100%' }} onClick={() => { fabRef.current?.focus(); setPanel(null); onAddFoodPause() }}>
                <ListItemIcon><HourglassEmptyRounded /></ListItemIcon><ListItemText>Add food pause</ListItemText>
              </ListItemButton>
              <ListItemButton component="button" type="button" sx={{ width: '100%' }} onClick={() => setPanel('life')}>
                <ListItemIcon><SelfImprovementRounded /></ListItemIcon><ListItemText>Life situations</ListItemText>
              </ListItemButton>
            </List> : <DialogContent sx={{ p: 2 }}>
              <Stack spacing={2}>
                {draft.step !== 'intro' && <Box>
                  <Tooltip title="Back" arrow><IconButton className="quiet-red-action" aria-label="Back" disabled={saving} onClick={() => setDraft((value) => ({ ...value, step: value.step === 'confirm' ? 'sweets' : 'intro' }))}><ArrowBackRounded /></IconButton></Tooltip>
                </Box>}
                {draft.step === 'intro' && <Box sx={{ display: 'flex', justifyContent: 'center' }}>
                  <ImageChoice large label="I want to eat something sweet" src={sweetIllustration} onChoose={() => { popoverRef.current?.focus(); setDraft((value) => ({ ...value, step: 'sweets' })) }} />
                </Box>}
                {draft.step === 'sweets' && <Box role="group" aria-label="Choose a sweet" sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
                  {sweets.map((sweet) => <ImageChoice key={sweet.id} label={sweet.label} src={sweet.image} onChoose={() => { popoverRef.current?.focus(); setDraft((value) => ({ ...value, selectedId: sweet.id, step: 'confirm' })) }} />)}
                </Box>}
                {draft.step === 'confirm' && <Stack spacing={2} sx={{ alignItems: 'center' }}>
                  <TextField label="Calories (optional)" type="number" value={calories} onChange={(event) => setDraft((value) => ({ ...value, calories: event.target.value }))} error={calories !== '' && (!Number.isFinite(Number(calories)) || Number(calories) < 0)} slotProps={{ htmlInput: { min: 0, step: 'any', inputMode: 'decimal' } }} />
                  <Button variant="contained" disabled={!selected || saving || (calories !== '' && (!Number.isFinite(Number(calories)) || Number(calories) < 0))} onClick={() => void save()}>Save</Button>
                </Stack>}
                {error && <Alert severity="error">{error}</Alert>}
              </Stack>
            </DialogContent>}
          </Box>
        </Paper>
      </ClickAwayListener>
    </Popper>
    <Dialog fullWidth maxWidth="sm" open={statisticsOpen} onClose={onCloseStatistics}>
      <DialogTitle>Help statistics<IconButton className="quiet-red-action" aria-label="Close help statistics" onClick={onCloseStatistics} sx={{ position: 'absolute', right: 12, top: 12 }}><CloseRounded /></IconButton></DialogTitle>
      <DialogContent><Stack spacing={2}>{loading ? <Typography color="text.secondary">Loading notes…</Typography> : loadError ? <Alert severity="error">Could not load your notes. Close and reopen to try again.</Alert> : items.length === 0 ? <Typography color="text.secondary">No notes yet.</Typography> : items.map((item) => <Box key={item.id} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}><Typography variant="caption" color="text.secondary">{new Date(item.createdAt).toLocaleString(undefined, { hourCycle: 'h23' })} · UTC {new Date(item.createdAt).toISOString().replace('T', ' ').slice(0, 16)}</Typography><Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', mt: 1 }}>{item.note}</Typography></Box>)}</Stack></DialogContent>
    </Dialog>
  </>
}
