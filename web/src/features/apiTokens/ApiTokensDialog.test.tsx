import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { apiRequest } from '../../api/client'
import { ApiTokensDialog } from './ApiTokensDialog'

vi.mock('../../api/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../api/client')>(),
  apiRequest: vi.fn(),
}))

it('creates a journal token, clears the one-time credential and can revoke it', async () => {
  const request = vi.mocked(apiRequest)
  const credential = 'bt_test_fixture_for_display'
  request.mockResolvedValueOnce({ items: [] }).mockResolvedValueOnce({
    id: 'my-token', name: 'Meal logger', scopes: ['journal:write'],
    createdAt: '2026-12-15T00:00:00Z', expiresAt: '2099-12-15T00:00:00Z', token: credential,
  }).mockResolvedValueOnce(undefined)

  render(<ApiTokensDialog onClose={vi.fn()} />)
  await screen.findByText('No API tokens yet.')
  const user = userEvent.setup()
  await user.type(screen.getByRole('textbox', { name: 'Token name' }), 'Meal logger')
  await user.click(screen.getByRole('checkbox', { name: 'Add, edit and delete meals, food pauses, foods and weigh-ins' }))
  await user.click(screen.getByRole('button', { name: 'Create token' }))

  expect(await screen.findByRole('textbox', { name: 'New API token' })).toHaveValue(credential)
  expect(request).toHaveBeenCalledWith('/v1/api-tokens', {
    method: 'POST',
    body: JSON.stringify({ name: 'Meal logger', scopes: ['journal:write'], expiresInDays: 90 }),
  })

  await user.click(screen.getByRole('button', { name: 'Done' }))
  expect(screen.queryByDisplayValue(credential)).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Revoke Meal logger' }))
  expect(request).toHaveBeenCalledWith('/v1/api-tokens/my-token', { method: 'DELETE' })
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Revoke Meal logger' })).not.toBeInTheDocument())
})
