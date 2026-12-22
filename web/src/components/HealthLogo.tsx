import { Box } from '@mui/material'

import { appName } from '../appName'
import mark from '../assets/health-favicon.svg'

export function HealthLogo({ size = 44 }: { size?: number }) {
  return <Box component="img" src={mark} alt={`${appName} logo`}
    sx={{ width: size, height: size, flexShrink: 0, display: 'block' }} />
}
