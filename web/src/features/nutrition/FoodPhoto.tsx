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

export function FoodPhoto({ path, name, hasPhoto, editable, maxThumbnails = 6, thumbnailSize = 76 }: {
  path: string
  name: string
  hasPhoto?: boolean
  editable: boolean
  maxThumbnails?: number
  thumbnailSize?: number
}) {
  const [selected, setSelected] = useState<number>()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { currentData, isError } = useGetFoodPhotoQuery(path, { skip: !hasPhoto })
  const [save] = useSaveFoodPhotoMutation()
  const photos = currentData ? [currentData.data, ...(currentData.additional ?? [])] : []
  const selectedPhoto = selected === undefined ? undefined : photos[selected]
  const src = (data: string) => `data:image/jpeg;base64,${data}`

  async function saveGallery(next: string[]) {
    await save({ path, photos: next }).unwrap()
  }

  async function addPhotos(files: File[]) {
    setError('')
    if (photos.length + files.length > 6) {
      setError('You can attach up to six photos.')
      return
    }
    setSaving(true)
    try {
      const next = [...photos]
      for (const file of files) next.push(await jpegFromFile(file))
      await saveGallery(next)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save the photos.')
    } finally {
      setSaving(false)
    }
  }

  async function removePhoto() {
    setSaving(true)
    setError('')
    try {
      await saveGallery(photos.filter((_photo, index) => index !== selected))
      setSelected(undefined)
    } catch {
      setError('Could not remove the photo.')
    } finally {
      setSaving(false)
    }
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length) void addPhotos(files)
  }

  return <Stack spacing={0.75} sx={{ alignItems: 'flex-start' }}>
    {photos.length > 0 && <Stack direction="row" sx={{ flexWrap: 'wrap', gap: 1, my: 0.5 }}>
      {photos.slice(0, maxThumbnails).map((photo, index) => <Button key={index} onClick={() => setSelected(index)}
        aria-label={photos.length === 1 ? `View photo of ${name}` : `View photo ${index + 1} of ${name}`}
        sx={{ p: 0, minWidth: 0, overflow: 'hidden' }}>
        <Box component="img" src={src(photo)} alt={name} sx={{ width: thumbnailSize, height: thumbnailSize, objectFit: 'cover', display: 'block' }} />
      </Button>)}
    </Stack>}
    {editable && (!hasPhoto || currentData) && photos.length < 6 && <Button component="label" size="small" disabled={saving} startIcon={<AddAPhotoOutlined />}
      sx={{ position: 'relative', overflow: 'hidden', '&:focus-within': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 } }}>
      {saving ? 'Saving…' : photos.length === 0 ? 'Add photo' : 'Add photos'}
      <Box component="input" type="file" accept="image/*" multiple onChange={pick} disabled={saving} aria-label={`Add photo to ${name}`}
        sx={{ position: 'absolute', width: 1, height: 1, opacity: 0, clipPath: 'inset(50%)' }} />
    </Button>}
    {!selectedPhoto && error && <Alert severity="error">{error}</Alert>}
    {isError && hasPhoto && <Box sx={{ color: 'text.secondary', fontSize: '0.75rem' }}>Photos unavailable</Box>}
    <Dialog open={Boolean(selectedPhoto)} onClose={saving ? undefined : () => setSelected(undefined)} maxWidth="sm" fullWidth>
      <DialogTitle>{name}</DialogTitle>
      <DialogContent dividers>
        {selectedPhoto && <Box component="img" src={src(selectedPhoto)} alt={name} sx={{ maxHeight: '65dvh', width: '100%', objectFit: 'contain', display: 'block' }} />}
        {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap' }}>
        {editable && <Button color="error" disabled={saving} onClick={() => void removePhoto()}>Remove photo</Button>}
        <Button onClick={() => setSelected(undefined)} disabled={saving}>Close</Button>
      </DialogActions>
    </Dialog>
  </Stack>
}
