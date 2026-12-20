import { Capacitor } from '@capacitor/core'
import { signIn, startAutomaticSignIn, supportsSSO } from '@domyshev/auth'
import { useEffect, useState, type FormEvent } from 'react'
import { useDispatch } from 'react-redux'
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded'
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, TextField, Typography } from '@mui/material'

import { healthApi, useRequestCodeMutation, useVerifyCodeMutation } from '../../api/healthApi'
import { apiRequest } from '../../api/client'
import { appName } from '../../appName'
import { DevServerLabel } from '../../components/DevServerLabel'
import type { AppDispatch } from '../../store'

function requestErrorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'data' in error) {
    const data = (error as { data?: { code?: string } }).data
    if (data?.code === 'rate_limited') return 'Too many code requests. Wait a moment and try again.'
  }
  return 'The code request could not be completed. Try again.'
}

export function LoginPage() {
  const dispatch = useDispatch<AppDispatch>()
  const mockMode = import.meta.env.DEV && (import.meta.env.MODE === 'dev-mock' || import.meta.env.MODE === 'dev-mock-agent')
  const [email, setEmail] = useState('')
  const [mockPending, setMockPending] = useState(false)
  const [mockError, setMockError] = useState(false)
  const [code, setCode] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [requestCode, requestState] = useRequestCodeMutation()
  const [verifyCode, verifyState] = useVerifyCodeMutation()
  const browserSSO = !Capacitor.isNativePlatform() && supportsSSO()
  const [showRetry, setShowRetry] = useState(false)

  useEffect(() => {
    if (!browserSSO) return
    const timer = window.setTimeout(() => {
      if (!startAutomaticSignIn()) setShowRetry(true)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [browserSSO])

  useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => setCooldown((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  async function submitEmail(event: FormEvent) {
    event.preventDefault()
    if (mockMode) {
      if (mockPending) return
      setMockPending(true)
      setMockError(false)
      try {
        await apiRequest<void>('/__mock/login', {
          method: 'POST',
          body: JSON.stringify({ email: email.trim() }),
          redirect: 'error',
        })
        dispatch(healthApi.util.invalidateTags(['Session']))
      } catch {
        setMockError(true)
      } finally {
        setMockPending(false)
      }
      return
    }

    try {
      await requestCode({ email }).unwrap()
      setCooldown(30)
      setStep('code')
    } catch {
      // The neutral API response normally prevents account enumeration.
    }
  }

  async function resendCode() {
    if (cooldown > 0) return
    try {
      await requestCode({ email }).unwrap()
      setCooldown(30)
    } catch {
      // Keep the result neutral so the UI does not reveal allowlist membership.
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault()
    try {
      await verifyCode({ email, code }).unwrap()
      dispatch(healthApi.util.invalidateTags(['Session']))
    } catch {
      // Mutation state renders the stable error below.
    }
  }

  if (browserSSO) return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Card sx={{ width: 'min(100%, 440px)', borderRadius: 5 }}><CardContent><Stack spacing={3}>
        {showRetry ? <>
          <Typography>Sign in with your Domyshev account.</Typography>
          <Button variant="contained" onClick={() => signIn()}>Continue with email</Button>
        </> : <CircularProgress aria-label="Signing in" sx={{ alignSelf: 'center' }} />}
      </Stack></CardContent></Card>
    </Box>
  )
  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Box sx={{ position: 'absolute', top: 0, insetInline: 0 }}><DevServerLabel /></Box>
      <Card sx={{ width: 'min(100%, 440px)', borderRadius: 5, overflow: 'hidden' }}>
        <Box sx={{ height: 6, bgcolor: 'primary.main' }} />
        <CardContent sx={{ p: { xs: 3, sm: 5 } }}>
          <Stack spacing={3}>
            <Box>
              <Typography color="primary" sx={{ fontWeight: 800, letterSpacing: '0.08em' }} variant="overline">
                {appName}
              </Typography>
              <Typography component="h1" variant="h2">Your training, privately organized.</Typography>
              <Typography color="text.secondary" sx={{ mt: 1 }}>
                {mockMode ? 'Enter an email to open the local demo.' : 'Sign in with the one-time code sent to your email.'}
              </Typography>
            </Box>

            {step === 'email' ? (
              <Box component="form" onSubmit={(event) => void submitEmail(event)}>
                <Stack spacing={2}>
                  <TextField
                    autoComplete="email"
                    label="Email"
                    onChange={(event) => setEmail(event.target.value)}
                    required
                    type="email"
                    value={email}
                  />
                  {requestState.isError && <Alert severity="error">{requestErrorMessage(requestState.error)}</Alert>}
                  {mockMode && mockError && <Alert severity="error">Could not sign in to the local demo. Check that the mock server is running.</Alert>}
                  <Button disabled={mockPending} endIcon={<ArrowForwardRounded />} type="submit" variant="contained">
                    {requestState.isLoading || mockPending
                      ? <CircularProgress color="inherit" size={22} />
                      : mockMode ? 'Sign in' : 'Send code'}
                  </Button>
                </Stack>
              </Box>
            ) : (
              <Box component="form" onSubmit={(event) => void submitCode(event)}>
                <Stack spacing={2}>
                  <Alert severity="info">If the address is allowed, a code was sent to {email}.</Alert>
                  <TextField
                    autoComplete="one-time-code"
                    autoFocus
                    label="Verification code"
                    onChange={(event) => setCode(event.target.value.replace(/\D/g, ''))}
                    required
                    slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 6, pattern: '[0-9]{4,6}' } }}
                    value={code}
                  />
                  {verifyState.isError && <Alert severity="error">The code is invalid or expired.</Alert>}
                  {requestState.isError && <Alert severity="error">{requestErrorMessage(requestState.error)}</Alert>}
                  <Button disabled={code.length < 4} type="submit" variant="contained">
                    {verifyState.isLoading ? <CircularProgress color="inherit" size={22} /> : 'Verify'}
                  </Button>
                  <Button disabled={cooldown > 0 || requestState.isLoading} onClick={() => void resendCode()}>
                    {cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend code'}
                  </Button>
                  <Button onClick={() => { setStep('email'); setCode(''); setCooldown(0) }}>Use another email</Button>
                </Stack>
              </Box>
            )}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  )
}
