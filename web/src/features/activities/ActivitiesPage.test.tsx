import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ActivitiesPage } from './ActivitiesPage'
import { TestProviders } from '../../test/TestProviders'

afterEach(() => vi.unstubAllGlobals())

function page(name: string, nextCursor: string) {
  return new Response(
    JSON.stringify({
      items: [
        {
          id: crypto.randomUUID(),
          type: 'swimming',
          name,
          startedAt: '2026-09-20T06:30:00Z',
          distanceM: 1500,
          durationS: 2400,
          caloriesKcal: 420,
          averageHrBpm: 132,
          averagePacePer100mS: 100,
          swimEnvironment: 'pool',
        },
      ],
      nextCursor,
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

describe('activities', () => {
  it('combines selected types, removes a type and resets to all', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      urls.push(String(input))
      return page('Session', '')
    }))
    const user = userEvent.setup()
    render(<ActivitiesPage />, { wrapper: TestProviders })
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.click(screen.getByRole('combobox', { name: 'Activity Type' }))
    await user.click(screen.getByRole('option', { name: 'Running' }))
    await user.click(screen.getByRole('option', { name: 'Swimming' }))
    await waitFor(() => expect(urls.some((url) => new URL(url, 'http://localhost').searchParams.get('type') === 'running,swimming')).toBe(true))
    expect(screen.getByRole('option', { name: 'Running', selected: true })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'Swimming', selected: true })).toBeInTheDocument()
    await user.click(screen.getByRole('option', { name: 'Running' }))
    expect(screen.getByRole('option', { name: 'Running', selected: false })).toBeInTheDocument()
    await waitFor(() => expect(new URL(urls.at(-1)!, 'http://localhost').searchParams.get('type')).toBe('swimming'))
    await user.click(screen.getByRole('option', { name: 'Swimming' }))
    expect(screen.queryAllByRole('option', { selected: true })).toHaveLength(0)
    await user.keyboard('{Escape}{Escape}')
    expect(screen.getByRole('button', { name: 'Filters' })).toBeInTheDocument()
  })

  it('appends cursor pages as the viewport reaches the end', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('cursor=next-page')) return page('Evening swim', '')
      return page('Morning swim', 'next-page')
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()

    render(<ActivitiesPage />, { wrapper: TestProviders })

    const icon = await screen.findByRole('img', { name: 'Morning swim' })
    expect(icon).toBeInTheDocument()
    await user.hover(icon)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Morning swim')
    await user.unhover(icon)
    expect(screen.getAllByText(/420 kcal/i).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/pool · 1:40 \/100m/i).length).toBeGreaterThan(0)
    expect(await screen.findByRole('img', { name: 'Evening swim' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Morning swim' })).toBeInTheDocument()
    await waitFor(() => {
      expect(String(fetchMock.mock.calls.at(-1)?.[0])).toContain('cursor=next-page')
    })
  })

  it('does not reuse a cursor from the previous filter', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('type=running')) return page('Filtered run', '')
      if (url.includes('cursor=all-next')) return page('Another unfiltered activity', '')
      return page('Unfiltered activity', 'all-next')
    })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()

    render(<ActivitiesPage />, { wrapper: TestProviders })

    expect(await screen.findByRole('img', { name: 'Unfiltered activity' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.click(screen.getByRole('combobox', { name: 'Activity Type' }))
    await user.click(screen.getByRole('option', { name: 'Running' }))
    await user.keyboard('{Escape}{Escape}')
    expect(await screen.findByRole('img', { name: 'Filtered run' })).toBeInTheDocument()

    expect(requestedUrls.some((url) => url.includes('type=running') && url.includes('cursor=all-next'))).toBe(false)
    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument()
  })

  it('omits unavailable metrics instead of rendering placeholders', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        items: [{ id: crypto.randomUUID(), type: 'strength', name: 'Strength session' }],
        nextCursor: '',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ))

    render(<ActivitiesPage />, { wrapper: TestProviders })

    expect(await screen.findByRole('img', { name: 'Strength session' })).toBeInTheDocument()
    expect(screen.queryByText('—')).not.toBeInTheDocument()
  })

  it('shows separate icons for cardio and other activities', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        items: [
          { id: crypto.randomUUID(), type: 'cardio', name: 'Cardio training' },
          { id: crypto.randomUUID(), type: 'other', name: 'Yoga' },
        ],
        nextCursor: '',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    ))

    render(<ActivitiesPage />, { wrapper: TestProviders })

    expect(within(await screen.findByRole('img', { name: 'Cardio training' })).getByTestId('MonitorHeartRoundedIcon')).toBeInTheDocument()
    expect(within(screen.getByRole('img', { name: 'Yoga' })).getByTestId('MoreHorizRoundedIcon')).toBeInTheDocument()
  })

  it('distinguishes an empty filter from an account with no activities', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => (
      new Response(JSON.stringify({ items: [], nextCursor: '' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    )))
    const user = userEvent.setup()

    render(<ActivitiesPage />, { wrapper: TestProviders })

    expect(await screen.findByText('No activities yet')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Filters' }))
    await user.click(screen.getByRole('combobox', { name: 'Activity Type' }))
    await user.click(screen.getByRole('option', { name: 'Cycling' }))
    await user.keyboard('{Escape}{Escape}')

    expect(await screen.findByText('No cycling activities')).toBeInTheDocument()
    expect(screen.getByText(/choose another filter/i)).toBeInTheDocument()
  })
})
