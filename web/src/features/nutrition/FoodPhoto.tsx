import { useState, type ChangeEvent } from 'react'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack } from '@mui/material'
import AddAPhotoOutlined from '@mui/icons-material/AddAPhotoOutlined'

import { useGetFoodPhotoQuery, useSaveFoodPhotoMutation } from '../../api/healthApi'

async function jpegFromFile(file: File) {
  if (file.size > 20_000_000) throw new Error('Choose a photo smaller than 20 MB.')
  const source = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = source
    try {
      await img.decode()
    } catch {
      throw new Error('Choose a photo that your browser can open.')
    }
    const scale = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('The photo could not be resized.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(img, 0, 0, canvas.width, canvas.height)
    const data = canvas.toDataURL('image/jpeg', 0.79).split(',')[1]
    if (!data || data.length > 800000) throw new Error('Choose a smaller photo.')
    return data
  } finally {
    URL.revokeObjectURL(source)
  }
}

export function FoodPhoto({ path, name, hasPhoto, editable }: {
  path: string
  name: string
  hasPhoto?: boolean
  editable: boolean
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { currentData, isError } = useGetFoodPhotoQuery(path, { skip: !hasPhoto })
  const [save] = useSaveFoodPhotoMutation()
  const src = currentData ? `data:image/jpeg;base64,${currentData.data}` : undefined

  async function changePhoto(file?: File) {
    setSaving(true)
    setError('')
    try {
      const data = file ? await jpegFromFile(file) : undefined
      await save({ path, data }).unwrap()
      if (!file) setOpen(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save this photo.')
    } finally {
      setSaving(false)
    }
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file) void changePhoto(file)
  }

  return <Stack spacing={0.75} sx={{ alignItems: 'flex-start' }}>
    {src && <Button onClick={() => setOpen(true)} aria-label={`View photo of ${name}`} sx={{ p: 0, minWidth: 0, overflow: 'hidden', my: 0.5 }}>
      <Box component="img" src={src} alt={name} sx={{ width: 76, height: 76, objectFit: 'cover', display: 'block' }} />
    </Button>}
    {!src && editable && <Button component="label" size="small" disabled={saving} startIcon={<AddAPhotoOutlined />}
      sx={{ position: 'relative', overflow: 'hidden', '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
      {saving ? 'Saving…' : 'Add photo'}
      <Box component="input" type="file" accept="image/*" onChange={pick} disabled={saving} aria-label={`Add photo to ${name}`}
        sx={{ position: 'absolute', width: 1, height: 1, opacity: 0, clipPath: 'inset(50%)' }} />
    </Button>}
    {!open && error && <Alert severity="error">{error}</Alert>}
    {!editable && isError && <Box sx={{ color: 'text.secondary', fontSize: '0.75rem' }}>Photo unavailable</Box>}
    <Dialog open={open && Boolean(src)} onClose={saving ? undefined : () => setOpen(false)} maxWidth="sm" fullWidth>
      <DialogTitle>{name}</DialogTitle>
      <DialogContent dividers>
        {src && <Box component="img" src={src} alt={name} sx={{ maxHeight: '65dvh', width: '100%', objectFit: 'contain', display: 'block' }} />}
        {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        {editable && <>
          <Button component="label" disabled={saving}
            sx={{ position: 'relative', overflow: 'hidden', '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main' } }}>
            Replace photo
            <Box component="input" type="file" accept="image/*" onChange={pick} disabled={saving} aria-label={`Replace photo of ${name}`}
              sx={{ position: 'absolute', width: 1, height: 1, opacity: 0, clipPath: 'inset(50%)' }} />
          </Button>
          <Button color="error" disabled={saving} onClick={() => void changePhoto()}>Remove photo</Button>
        </>}
        <Button onClick={() => setOpen(false)} disabled={saving}>Close</Button>
      </DialogActions>
    </Dialog>
  </Stack>
}
