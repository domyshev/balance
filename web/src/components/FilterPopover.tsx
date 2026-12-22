import { useId, useState, type ReactNode } from 'react'
import FilterListRounded from '@mui/icons-material/FilterListRounded'
import { Badge, Box, IconButton, Popover, Tooltip } from '@mui/material'

export function FilterPopover({ count, children }: { count: number; children: ReactNode }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const id = useId()
  const label = count === 0 ? 'Filters' : `Filters (${count} active)`
  return <>
    <Tooltip arrow title={label}>
      <IconButton aria-label={label} aria-haspopup="dialog" aria-expanded={Boolean(anchor)}
        aria-controls={anchor ? id : undefined} color={count ? 'primary' : 'default'}
        onClick={(event) => setAnchor(event.currentTarget)} sx={{
          border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 0.75,
        }}>
        <Badge badgeContent={count} color="primary"><FilterListRounded fontSize="small" /></Badge>
      </IconButton>
    </Tooltip>
    <Popover anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      slotProps={{ paper: { id, role: 'dialog', 'aria-label': 'Filters', sx: {
        mt: 1, overflow: 'visible', borderRadius: 2,
        '&::before': {
          content: '""', position: 'absolute', top: -5, left: 12, width: 10, height: 10,
          transform: 'rotate(45deg)', bgcolor: 'background.paper',
        },
      } } }}>
      <Box sx={{ width: 'min(312px, calc(100vw - 32px))', p: 1.5, ...compactFilterField }}>{children}</Box>
    </Popover>
  </>
}

const compactFilterField = {
  '& .MuiOutlinedInput-root.MuiAutocomplete-inputRoot': {
    height: '30px', flexWrap: 'nowrap', py: 0, pl: 1,
    '& .MuiAutocomplete-input': { py: 0, pl: 0.5, minWidth: 34 },
    '& .MuiAutocomplete-endAdornment': { top: 'calc(50% - 14px)' },
  },
  '& .MuiInputLabel-root:not(.MuiInputLabel-shrink)': { transform: 'translate(12px, 5px) scale(1)' },
}
