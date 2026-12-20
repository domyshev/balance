import { Typography } from '@mui/material'

export function DevServerLabel() {
  const target = import.meta.env.DEV && document.querySelector<HTMLMetaElement>('meta[name="dev-api-target"]')?.content
  if (!target) return null

  return (
    <Typography component="div" color="text.secondary" sx={{ textAlign: 'center', pt: 0.75, fontSize: 11, fontWeight: 700, letterSpacing: '0.08em' }}>
      DEV SERVER / {target}
    </Typography>
  )
}
