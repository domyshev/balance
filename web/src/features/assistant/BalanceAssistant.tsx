import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { useLocation } from 'react-router-dom'
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded'
import CloseRounded from '@mui/icons-material/CloseRounded'
import { Dialog, DialogContent, DialogTitle, Fab, IconButton, Typography, useMediaQuery, useTheme } from '@mui/material'
import type { ChatClient } from '@domyshev/assistant-chat'
import { apiRequest } from '../../api/client'
import { healthApi } from '../../api/healthApi'
import type { components } from '../../api/schema'
import type { AppDispatch } from '../../store'

type BalanceTurn = components['schemas']['AssistantTurn']
type BalanceHistory = components['schemas']['AssistantHistory']
const historyPath = '/v1/assistant/history'
const turnsPath = '/v1/assistant/turns'
const AssistantChat = lazy(async () => ({ default: (await import('@domyshev/assistant-chat')).AssistantChat }))

export function BalanceAssistant() {
  const [panel, setPanel] = useState<'unused' | 'open' | 'closed'>('unused')
  const [enabled, setEnabled] = useState<boolean>()
  const open = panel === 'open'
  const theme = useTheme()
  const mobile = useMediaQuery(theme.breakpoints.down('sm'))
  const { pathname } = useLocation()
  const page = useRef(pathname)
  const lastMealChange = useRef<string>(null)
  const dispatch = useDispatch<AppDispatch>()

  useEffect(() => { page.current = pathname }, [pathname])

  const client = useMemo<ChatClient>(() => ({
    async loadHistory(before, signal) {
      const query = before === null ? '' : `?before=${encodeURIComponent(before)}`
      const history = await apiRequest<BalanceHistory>(`${historyPath}${query}`, { signal })
      signal.throwIfAborted()
      setEnabled(history.enabled)
      if (before === null) {
        const lastChange = [...history.turns].reverse().find((turn) => turn.changedMeals && turn.state !== 'pending')
        if (lastChange && lastMealChange.current !== lastChange.requestId) {
          lastMealChange.current = lastChange.requestId
          dispatch(healthApi.util.invalidateTags(['Meals', 'FoodPhotos']))
        }
      }
      return { turns: history.turns, nextCursor: history.nextCursor }
    },
    async send(message, signal) {
      await apiRequest(turnsPath, {
        method: 'POST', signal,
        body: JSON.stringify({ ...message, page: page.current, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' }),
      })
    },
    async getTurnState(requestId, signal) {
      const { state } = await apiRequest<BalanceTurn>(`${turnsPath}/${encodeURIComponent(requestId)}`, { signal })
      return state
    },
  }), [dispatch])

  return <>
    <Fab aria-label="AI assistant" aria-haspopup="dialog" aria-expanded={open} color="primary"
      onClick={() => setPanel('open')} sx={{
        position: 'fixed', right: 'max(16px, env(safe-area-inset-right))', bottom: 'max(16px, env(safe-area-inset-bottom))',
        zIndex: theme.zIndex.speedDial, width: { xs: 56, sm: 48 }, height: { xs: 56, sm: 48 },
      }}>
      <AutoAwesomeRounded />
    </Fab>
    {panel !== 'unused' && <Dialog open={open} onClose={() => setPanel('closed')} keepMounted fullScreen={mobile} fullWidth maxWidth="sm"
      aria-labelledby="balance-assistant-title" slotProps={{ paper: { sx: { overflow: 'hidden' } } }}>
      <DialogTitle id="balance-assistant-title" sx={{ pr: 7 }}>
        Balance Assistant
        <IconButton aria-label="Close assistant" className="quiet-red-action" onClick={() => setPanel('closed')}
          sx={{ position: 'absolute', top: 12, right: 12 }}><CloseRounded /></IconButton>
      </DialogTitle>
      {enabled !== undefined && <Typography variant="body2" color="text.secondary" sx={{ px: 3, pb: 1.5 }}>
        {enabled ? 'OpenRouter processes chat messages and the Balance records the assistant retrieves for your request.' : 'The assistant is unavailable until an OpenRouter model is configured.'}
      </Typography>}
      <DialogContent dividers sx={{ display: 'flex', flex: mobile ? 1 : 'none', height: mobile ? 'auto' : 'min(66dvh, 38rem)', minHeight: 0, p: 0 }}>
        <Suspense fallback={<Typography role="status" sx={{ p: 2 }}>Loading assistant…</Typography>}>
          <AssistantChat client={client} active={open} sendDisabled={!enabled} assistantLabel="Balance Assistant"
            greeting={enabled ? 'Ask about your Balance records or tell me what you ate.' : undefined}
            failedTurnText="The reply could not be completed. If you asked to save a meal, check your journal before retrying." />
        </Suspense>
      </DialogContent>
    </Dialog>}
  </>
}
