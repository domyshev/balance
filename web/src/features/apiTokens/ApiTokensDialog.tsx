import { formatDate } from '../../dateFormat'
import { useEffect, useState, type FormEvent } from 'react'
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControlLabel, FormGroup, MenuItem, Stack, TextField, Typography,
} from '@mui/material'

import { ApiError, apiRequest } from '../../api/client'
import type { components } from '../../api/schema'

type ApiToken = components['schemas']['APIToken']
type Scope = components['schemas']['APITokenScope']

const permissions: Record<Scope, string> = {
  read: 'Read health data',
  'journal:write': 'Add, edit and delete meals, food pauses, foods and weigh-ins',
  'weigh_ins:ingest': 'Send weigh-ins from Home Assistant',
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError && error.status < 500 ? error.message : fallback
}

export function ApiTokensDialog({ onClose }: { onClose: () => void }) {
  const [items, setItems] = useState<ApiToken[]>([])
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<Scope[]>([])
  const [lifetime, setLifetime] = useState(90)
  const [credential, setCredential] = useState('')
  const [copied, setCopied] = useState(false)
  const [loading, setLoading] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    apiRequest<components['schemas']['APITokenList']>('/v1/api-tokens', { signal: controller.signal })
      .then(({ items }) => { if (!controller.signal.aborted) setItems(items) })
      .catch(() => { if (!controller.signal.aborted) setError('Could not load API tokens.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [])

  async function createToken(event: FormEvent) {
    event.preventDefault()
    if (pending || name.trim() === '' || scopes.length === 0 || credential) return
    setPending(true)
    setError('')
    try {
      const result = await apiRequest<components['schemas']['CreatedAPIToken']>('/v1/api-tokens', {
        method: 'POST',
        body: JSON.stringify({ name: name.trim(), scopes, expiresInDays: lifetime }),
      })
      const { token, ...metadata } = result
      setItems((current) => [metadata, ...current])
      setCredential(token)
      setCopied(false)
      setName('')
    } catch (error) {
      setError(errorMessage(error, 'Could not create an API token.'))
    } finally {
      setPending(false)
    }
  }

  async function revokeToken(id: string) {
    setPending(true)
    setError('')
    try {
      await apiRequest<void>(`/v1/api-tokens/${id}`, { method: 'DELETE' })
      setItems((current) => current.filter((item) => item.id !== id))
    } catch (error) {
      setError(errorMessage(error, 'Could not revoke the API token.'))
    } finally {
      setPending(false)
    }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(credential)
      setCopied(true)
    } catch {
      setError('Clipboard unavailable. Select the token and copy it manually.')
    }
  }

  return (
    <Dialog open fullWidth maxWidth="sm" onClose={pending ? undefined : onClose} aria-labelledby="api-tokens-title">
      <DialogTitle id="api-tokens-title">API tokens</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {credential ? (
            <Stack spacing={1.5}>
              <Alert severity="info">Copy this token now. It is shown only once.</Alert>
              <TextField fullWidth label="New API token" value={credential} autoComplete="off"
                slotProps={{ input: { readOnly: true }, htmlInput: { spellCheck: false } }} />
              <Stack direction="row" spacing={1}>
                <Button variant="contained" onClick={() => void copyToken()}>{copied ? 'Copied' : 'Copy token'}</Button>
                <Button onClick={() => { setCredential(''); setError('') }}>Done</Button>
              </Stack>
            </Stack>
          ) : (
            <Box component="form" onSubmit={(event) => void createToken(event)}>
              <Stack spacing={1.5}>
                <TextField label="Token name" required value={name} onChange={(event) => setName(event.target.value)}
                  slotProps={{ htmlInput: { maxLength: 100 } }} />
                <TextField select label="Expires after" value={lifetime} onChange={(event) => setLifetime(Number(event.target.value))}>
                  {[7, 30, 90, 365].map((days) => <MenuItem key={days} value={days}>{days} days</MenuItem>)}
                </TextField>
                <FormGroup aria-label="Token permissions">
                  {(Object.entries(permissions) as [Scope, string][]).map(([scope, label]) => (
                    <FormControlLabel key={scope} label={label} control={
                      <Checkbox checked={scopes.includes(scope)} onChange={(_, checked) => {
                        setScopes((current) => checked ? [...current, scope] : current.filter((item) => item !== scope))
                      }} />
                    } />
                  ))}
                </FormGroup>
                <Button type="submit" variant="contained" disabled={loading || pending || name.trim() === '' || scopes.length === 0}>
                  Create token
                </Button>
              </Stack>
            </Box>
          )}
          <Divider />
          {loading && <CircularProgress size={24} aria-label="Loading API tokens" />}
          {!loading && items.length === 0 && !error && <Typography color="text.secondary">No API tokens yet.</Typography>}
          {items.map((item) => (
            <Stack key={item.id} direction="row" spacing={1} sx={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                <Typography sx={{ fontWeight: 650 }}>{item.name}</Typography>
                <Typography variant="body2" color="text.secondary">{item.scopes.map((scope) => permissions[scope]).join(' · ')}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {new Date(item.expiresAt).getTime() <= Date.now() ? 'Expired' : `Expires ${formatDate(new Date(item.expiresAt))}`}
                </Typography>
              </Box>
              <Button color="error" disabled={pending || Boolean(credential)} aria-label={`Revoke ${item.name}`}
                onClick={() => void revokeToken(item.id)}>Revoke</Button>
            </Stack>
          ))}
        </Stack>
      </DialogContent>
      <DialogActions><Button disabled={pending} onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}
