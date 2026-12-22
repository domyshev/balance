import DirectionsRunRounded from '@mui/icons-material/DirectionsRunRounded'
import MoreHorizRounded from '@mui/icons-material/MoreHorizRounded'
import MonitorHeartRounded from '@mui/icons-material/MonitorHeartRounded'
import { Box, Tooltip } from '@mui/material'

import swimmingImage from '../../assets/activities/swimming.png'
import walkingImage from '../../assets/activities/walking.png'
import strengthImage from '../../assets/activities/strength.png'
import poolImage from '../../assets/activities/pool.png'
import type { Activity } from '../../api/healthApi'
import { GoldStars } from '../../components/GoldStars'

const images: Record<string, string> = {
  swimming: swimmingImage,
  walking: walkingImage,
  strength: strengthImage,
}

export function ActivityIcon({ activity, detail = false }: { activity: Activity; detail?: boolean }) {
  const name = activity.name || activity.type.replaceAll('_', ' ')

  return (
    <Tooltip title={name}>
      <Box
        aria-label={name}
        component="span"
        role="img"
        tabIndex={detail ? 0 : undefined}
        sx={{ alignItems: 'center', color: 'text.primary', display: 'inline-flex', flexShrink: 0, height: detail ? 54 : 36, justifyContent: 'center', p: 0.75, position: 'relative', verticalAlign: 'middle', width: detail ? 72 : 48 }}
      >
        <Box aria-hidden="true" sx={{ position: 'absolute', inset: -5, pointerEvents: 'none' }}><GoldStars /></Box>
        <ActivityGlyph type={activity.type} pool={activity.swimEnvironment === 'pool'} />
      </Box>
    </Tooltip>
  )
}

export function ActivityGlyph({ type, pool = false }: { type: string; pool?: boolean }) {
  const image = type === 'swimming' && pool ? poolImage : images[type]
  return type === 'elliptical' ? (
    <Box aria-hidden="true" component="svg" viewBox="0 0 64 48" sx={{ height: '100%', width: '100%' }}>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3">
        <circle cx="32" cy="6" r="3" fill="currentColor" /><path d="m31 11-5 10 10 5 5 9m-11-22 8 6 6-4m-17 7-7 12m-4-9 8 15M14 40h36M25 40l10-5 10 5M46 10l4 30M14 21l3 19" />
        <ellipse cx="39" cy="40" rx="13" ry="4" />
      </g>
    </Box>
  ) : type === 'cycling' ? (
    <Box aria-hidden="true" component="svg" viewBox="0 0 80 48" sx={{ height: '100%', width: '100%' }}>
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.4">
        <circle cx="17" cy="34" r="11" /><circle cx="63" cy="34" r="11" />
        <path d="M17 34 29 16 40 34H17l17-14h18l11 14M40 34 29 16m-4 0h8m19 4-3-9h6l3 3M36 34h8" />
      </g>
    </Box>
  ) : image ? (
    <Box aria-hidden="true" component="span" sx={{ backgroundColor: 'currentColor', height: '100%', width: '100%', maskImage: `url(${image})`, WebkitMaskImage: `url(${image})`, maskPosition: 'center', maskRepeat: 'no-repeat', maskSize: 'contain' }} />
  ) : type === 'running' ? <DirectionsRunRounded aria-hidden="true" /> : type === 'cardio' ? <MonitorHeartRounded aria-hidden="true" /> : <MoreHorizRounded aria-hidden="true" />
}
