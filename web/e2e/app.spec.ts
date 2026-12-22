import { expect, test, type Page, type Route } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import type { components } from '../src/api/schema'

const user = { id: 'user-1', email: 'runner@example.com', displayName: 'Runner', role: 'user' }

async function fulfill(route: Route, body: unknown, status = 200) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    body: status === 204 ? '' : JSON.stringify(body),
  })
}

async function mockBaseApi(page: Page, authenticated = true) {
  let signedIn = authenticated
  await page.route('**/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/v1/me') {
      await fulfill(route, signedIn ? user : { error: { code: 'unauthorized', message: 'sign in required' } }, signedIn ? 200 : 401)
      return
    }
    if (url.pathname === '/v1/auth/request-code') {
      await fulfill(route, { status: 'accepted' }, 202)
      return
    }
    if (url.pathname === '/v1/auth/verify-code') {
      signedIn = true
      await fulfill(route, user)
      return
    }
    if (url.pathname === '/v1/auth/logout') {
      signedIn = false
      await fulfill(route, undefined, 204)
      return
    }
    if (['/v1/activities/statistics', '/v1/weigh-ins/statistics'].includes(url.pathname)) {
      return fulfill(route, { items: [] })
    }
    if (url.pathname === '/v1/activities') {
      await fulfill(route, { items: [], nextCursor: '' })
      return
    }
    if (url.pathname === '/v1/integrations/garmin') {
      await fulfill(route, { status: 'not_connected' })
      return
    }
    await fulfill(route, { error: { code: 'not_found', message: url.pathname } }, 404)
  })
}

test('passwordless login opens the dashboard and logout ends the server session', async ({ page }) => {
  await mockBaseApi(page, false)
  await page.goto('/')

  const email = page.getByLabel('Email')
  await email.fill('runner@example.com')
  await email.press('Tab')
  await expect(page.getByRole('button', { name: 'Send code' })).toBeFocused()
  await page.keyboard.press('Enter')
  const code = page.getByLabel('Verification code')
  await expect(code).toBeFocused()
  await code.fill('123456')
  await code.press('Enter')

  await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByText('runner@example.com')).toBeVisible()
  await page.getByRole('menuitem', { name: /Log out/ }).click()
  await expect(page.getByRole('heading', { name: /privately organized/i })).toBeVisible()
})

test('Garmin MFA remains usable on a mobile viewport', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'mobile-specific flow')
  let connected = false
  await page.route('**/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/v1/me') return fulfill(route, user)
    if (url.pathname === '/v1/activities') return fulfill(route, { items: [], nextCursor: '' })
    if (url.pathname === '/v1/integrations/garmin' && request.method() === 'GET') {
      return fulfill(route, { status: connected ? 'connected' : 'not_connected' })
    }
    if (url.pathname.endsWith('/connect')) {
      return fulfill(route, { status: 'mfa_required', challengeId: 'challenge-1' })
    }
    if (url.pathname.includes('/challenges/challenge-1/verify')) {
      connected = true
      return fulfill(route, { status: 'connected' })
    }
    return fulfill(route, {}, 404)
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Garmin settings' }).click()
  await page.getByLabel('Garmin email').fill('athlete@example.com')
  await page.getByLabel('Garmin password').fill('not-stored')
  await page.getByRole('button', { name: 'Connect Garmin' }).click()
  await expect(page.getByLabel('Garmin password')).toHaveCount(0)
  await page.getByLabel('MFA code').fill('654321')
  await page.getByRole('button', { name: 'Verify MFA' }).click()
  await expect(page.getByText('Connected')).toBeVisible()
})

test('manual sync reaches completion and activity filter updates the cursor query', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'desktop flow')
  let syncReads = 0
  let filtered = false
  await page.route('**/v1/**', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname === '/v1/me') return fulfill(route, user)
    if (url.pathname === '/v1/integrations/garmin') return fulfill(route, { status: 'connected' })
    if (url.pathname === '/v1/activities') {
      filtered ||= url.searchParams.get('type') === 'swimming'
      return fulfill(route, { items: [], nextCursor: '' })
    }
    if (url.pathname === '/v1/sync-runs' && request.method() === 'POST') {
      return fulfill(route, { syncRunId: 'run-1', status: 'queued' }, 202)
    }
    if (url.pathname === '/v1/sync-runs/run-1') {
      syncReads += 1
      return fulfill(route, {
        id: 'run-1', status: syncReads > 1 ? 'succeeded' : 'running', startedAt: '2026-09-21T13:00:00Z', finishedAt: '2026-09-21T13:01:00Z',
        discoveredCount: 1, importedCount: syncReads > 1 ? 1 : 0, updatedCount: 0, failedCount: 0,
      })
    }
    return fulfill(route, {}, 404)
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Sync now' }).click()
  // The app polls active sync runs every ten seconds.
  await expect(page.getByText('Synced:').first()).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Swimming', exact: true }).click()
  await expect.poll(() => filtered).toBe(true)
})

test('login and dashboard pass automated accessibility checks', async ({ page }) => {
  await mockBaseApi(page, false)
  await page.goto('/')

  const loginResults = await new AxeBuilder({ page }).analyze()
  expect(loginResults.violations).toEqual([])

  await page.getByLabel('Email').fill('runner@example.com')
  await page.getByRole('button', { name: 'Send code' }).click()
  await page.getByLabel('Verification code').fill('123456')
  await page.getByRole('button', { name: 'Verify' }).click()
  await expect(page.getByRole('heading', { name: 'Activities', exact: true })).toBeVisible()

  const dashboardResults = await new AxeBuilder({ page }).analyze()
  expect(dashboardResults.violations).toEqual([])
})

test('cardio field choices remain separate in list and detail views', async ({ page }) => {
  await mockBaseApi(page)
  const activity = { id: '11111111-1111-4111-8111-111111111111', type: 'cardio', name: 'Cardio session', startedAt: '2026-09-21T13:00:00Z', distanceM: 1200, durationS: 1800 }
  const settings: { type: string; view: string; fields: string[] }[] = []
  await page.route('**/v1/activities**', async (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/v1/activities/statistics') return fulfill(route, { items: [] })
    await fulfill(route, url.pathname === '/v1/activities' ? { items: [activity], nextCursor: '' } : activity)
  })
  await page.route('**/v1/activity-field-settings', async (route) => {
    if (route.request().method() === 'POST') {
      const value = route.request().postDataJSON() as { type: string; view: string; fields: string[] }
      const index = settings.findIndex((item) => item.type === value.type && item.view === value.view)
      if (index >= 0) settings[index] = value
      else settings.push(value)
      await fulfill(route, value)
    } else await fulfill(route, { items: settings })
  })
  await page.goto('/')
  const card = page.getByRole('link', { name: /cardio session/i })
  await expect(card).toBeVisible()
  const icon = await card.getByRole('img', { name: 'Cardio session' }).boundingBox()
  expect(icon?.width).toBe(48)
  expect(icon?.height).toBe(36)
  await expect(card.getByText('1.20 km')).toHaveCount(0)
  await page.getByRole('button', { name: 'Choose list fields for cardio' }).click()
  await page.getByRole('checkbox', { name: 'Distance' }).check()
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(card.getByText('1.20 km')).toBeVisible()
  await card.click()
  await expect(page.getByRole('heading', { name: 'Cardio session' })).toBeVisible()
  await expect(page.getByText('1.20 km')).toHaveCount(0)
  await page.getByRole('button', { name: 'Choose detail fields for cardio' }).click()
  await expect(page.getByRole('checkbox', { name: 'Distance' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Done' }).click()
  await page.getByRole('link', { name: /back to activities/i }).click()
  await expect(page.getByRole('link', { name: /cardio session/i }).getByText('1.20 km')).toBeVisible()
})

test('theme choice persists after reload', async ({ page }) => {
  await mockBaseApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('button', { name: 'Light theme' }).click()
  await expect(page.getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'true')
  await page.reload()
  await page.getByRole('button', { name: 'Menu' }).click()
  await expect(page.getByRole('button', { name: 'Light theme' })).toHaveAttribute('aria-pressed', 'true')
})

test('activity filters and the quick actions button work in both themes', async ({ page }, testInfo) => {
  await mockBaseApi(page)
  await page.goto('/')
  const help = page.getByRole('button', { name: 'Quick actions. Drag to move' })
  const helpSize = testInfo.project.name.includes('mobile') ? '56px' : '46px'
  await expect(help).toHaveCSS('width', helpSize)
  await expect(help).toHaveCSS('height', helpSize)
  await expect(page.getByText('A focused record of every imported workout.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Running', exact: true }).click()
  await page.getByRole('button', { name: 'Swimming', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Running', pressed: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Swimming', pressed: true })).toBeVisible()
  for (const theme of ['Light', 'Dark']) {
    await page.getByRole('button', { name: 'Menu', exact: true }).click()
    await page.getByRole('button', { name: `${theme} theme` }).click()
    await expect(page.locator('body')).toHaveCSS('background-color', theme === 'Light' ? 'rgb(244, 244, 244)' : 'rgb(16, 16, 16)')
    await expect(page.getByRole('button', { name: `${theme} theme` })).toHaveCSS('height', '30px')
    await page.screenshot({ path: testInfo.outputPath(`${theme.toLowerCase()}-menu.png`), animations: 'disabled' })
    await page.keyboard.press('Escape')
    await expect(page.locator('.MuiMenu-root')).toHaveCount(0)
    await page.mouse.move(0, 0)
    await help.focus()
    await expect(page.getByRole('tooltip')).toHaveCount(0)
    const results = await new AxeBuilder({ page }).analyze()
    expect(results.violations).toEqual([])
    await help.focus()
    await expect(help).toHaveCSS('outline-style', 'solid')
    await expect(help).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await page.screenshot({ path: testInfo.outputPath(`${theme.toLowerCase()}-dashboard.png`), animations: 'disabled' })
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
  }
  await help.click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('quick actions button uses the requested size and stays within the viewport when moved', async ({ page }, testInfo) => {
  await mockBaseApi(page)
  await page.goto('/')
  const button = page.getByRole('button', { name: /^quick actions/i })
  const box = await button.boundingBox()
  expect(box).not.toBeNull()
  const mobile = testInfo.project.name.includes('mobile')
  expect(box!.width).toBe(mobile ? 56 : 46)
  expect(box!.height).toBe(mobile ? 56 : 46)
  expect(page.viewportSize()!.width - box!.x - box!.width).toBe(16)
  await button.focus()
  await page.keyboard.press('ArrowRight')
  const moved = await button.boundingBox()
  expect(moved!.x + moved!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
})

test('section icons open the catalog and mark the active page', async ({ page }, testInfo) => {
  await mockBaseApi(page)
  await page.route('**/v1/food-catalog?**', (route) => fulfill(route, { items: [] }))
  if (testInfo.project.name.includes('mobile')) await page.setViewportSize({ width: 320, height: 700 })
  await page.goto('/')
  const navigation = page.getByRole('navigation', { name: 'App sections' })
  await expect(navigation.getByRole('link')).toHaveCount(5)
  await expect(navigation.getByRole('link', { name: 'Activities', exact: true })).toHaveAttribute('aria-current', 'page')
  const catalog = navigation.getByRole('link', { name: 'Food catalog' })
  if (!testInfo.project.name.includes('mobile')) {
    await catalog.hover()
    await expect(page.getByRole('tooltip')).toHaveText('Food catalog')
  }
  await catalog.click()
  await expect(page).toHaveURL('/food-catalog')
  await expect(catalog).toHaveAttribute('aria-current', 'page')
})

test('activity icons have no background and follow the selected theme', async ({ page }) => {
  await mockBaseApi(page)
  const types = ['swimming', 'walking', 'strength', 'cycling', 'elliptical', 'cardio', 'running', 'other']
  await page.route('**/v1/activities?**', async (route) => {
    await fulfill(route, { items: types.map((type, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`, type, name: `${type} session` })), nextCursor: '' })
  })
  await page.goto('/')
  const icon = page.getByRole('img', { name: 'walking session' })
  await expect(icon).toBeVisible()
  await expect(icon).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(icon).toHaveCSS('color', 'rgb(245, 245, 245)')
  for (const type of types) {
    const item = page.getByRole('img', { name: `${type} session` })
    await expect(item.locator('svg path[fill="#d5a43e"]')).toHaveCount(7)
  }
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('button', { name: 'Light theme' }).click()
  await page.keyboard.press('Escape')
  await expect(icon).toHaveCSS('color', 'rgb(22, 22, 22)')
  await expect(icon).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

test('quick actions use a transparent plus and retain the Life situations illustration', async ({ page }) => {
  await mockBaseApi(page)
  await page.goto('/')
  const fab = page.getByRole('button', { name: /^quick actions/i })
  await expect(fab).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(fab.locator('.quick-plus')).toBeVisible()
  await fab.click()
  const popover = page.locator('#quick-actions-popover')
  await expect(popover).toBeVisible()
  const fabBox = await fab.boundingBox()
  const popoverBox = await popover.boundingBox()
  const arrowBox = await popover.locator('.help-arrow').boundingBox()
  expect(popoverBox!.y + popoverBox!.height).toBeLessThan(fabBox!.y)
  expect(Math.abs(arrowBox!.x + arrowBox!.width / 2 - (fabBox!.x + fabBox!.width / 2))).toBeLessThan(2)
  await expect(popover.getByRole('button')).toHaveText(['Add meal', 'Add food pause', 'Life situations'])
  await popover.getByRole('button', { name: 'Life situations' }).click()
  const picture = page.getByRole('button', { name: 'I want to eat something sweet' })
  const box = await picture.boundingBox()
  expect(box?.width).toBe(box?.height)
  await expect(picture.locator('img')).toHaveCSS('filter', 'none')
  await picture.click()
  await expect(page.getByRole('group', { name: 'Choose a sweet' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(popover).not.toBeVisible()
  await expect(fab).toBeFocused()
  for (let i = 0; i < 50; i += 1) await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(popover).toBeVisible()
  const movedFab = await fab.boundingBox()
  const movedPopover = await popover.boundingBox()
  expect(movedPopover!.y).toBeGreaterThan(movedFab!.y + movedFab!.height)
})

test('back and close controls brighten on hover without a background', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name.includes('mobile'), 'hover is tested with a pointer')
  await mockBaseApi(page)
  await page.route('**/v1/activities/*', async (route) => {
    await fulfill(route, { id: '11111111-1111-4111-8111-111111111111', type: 'cardio', name: 'Training' })
  })
  await page.goto('/activities/11111111-1111-4111-8111-111111111111')
  const back = page.getByRole('link', { name: 'Back to activities' })
  await expect(back).toBeVisible()
  await expect(back).toHaveCSS('color', 'rgb(239, 68, 68)')
  await back.hover()
  await expect(back).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(back).toHaveCSS('color', 'rgb(255, 133, 133)')
  await page.getByRole('button', { name: 'Menu' }).click()
  await page.getByRole('menuitem', { name: /about/i }).click()
  const close = page.getByRole('button', { name: 'Close about' })
  await expect(close).toHaveCSS('color', 'rgb(239, 68, 68)')
  await close.hover()
  await expect(close).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(close).toHaveCSS('color', 'rgb(255, 133, 133)')
})

test('Life situations restores an unfinished choice within the tab', async ({ page }) => {
  await mockBaseApi(page)
  let savedNote = ''
  await page.route('**/v1/help-notes', async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { note: string }
      savedNote = body.note
      await fulfill(route, { id: 'note-1', note: body.note, createdAt: '2026-01-01T00:00:00Z' })
    } else await fulfill(route, { items: [] })
  })
  await page.goto('/')
  const fab = page.getByRole('button', { name: /^quick actions/i })
  await fab.click()
  await page.getByRole('button', { name: 'Life situations' }).click()
  const intro = page.getByRole('button', { name: 'I want to eat something sweet' })
  await expect(intro).toHaveCSS('border-radius', '0px')
  await expect(intro).toHaveCSS('border-width', '0px')
  await expect(page.getByRole('group', { name: 'Choose a sweet' })).toHaveCount(0)
  await expect(page.getByLabel('Calories (optional)')).toHaveCount(0)
  await intro.click()
  const choices = page.getByRole('group', { name: 'Choose a sweet' })
  await expect(choices.getByRole('button')).toHaveCount(6)
  await expect(page.getByLabel('Calories (optional)')).toHaveCount(0)
  await expect(choices.getByRole('button', { name: 'Candy', exact: true })).toHaveCSS('border-radius', '0px')
  await choices.getByRole('button', { name: 'Candy', exact: true }).click()
  await page.getByLabel('Calories (optional)').fill('42')
  await fab.click()
  await expect(page.getByRole('dialog', { name: 'Life situations' })).toHaveCount(0)
  await page.reload()
  await page.getByRole('button', { name: /^quick actions/i }).click()
  await page.getByRole('button', { name: 'Life situations' }).click()
  await expect(page.getByLabel('Calories (optional)')).toHaveValue('42')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect.poll(() => savedNote).toBe('Wanted to eat: Candy · 42 kcal')
  await page.getByRole('button', { name: /^quick actions/i }).click()
  await page.getByRole('button', { name: 'Life situations' }).click()
  await expect(page.getByRole('button', { name: 'I want to eat something sweet' })).toBeVisible()
})

test('touch shows image tooltips until the finger is lifted', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'touch-specific flow')
  await mockBaseApi(page)
  await page.goto('/')
  await page.getByRole('button', { name: /^quick actions/i }).tap()
  await page.getByRole('button', { name: 'Life situations' }).tap()
  const touch = await page.context().newCDPSession(page)
  async function hold(locator: ReturnType<typeof page.getByRole>) {
    const box = await locator.boundingBox()
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }] })
  }
  async function release() {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  await hold(page.getByRole('button', { name: 'I want to eat something sweet' }))
  await expect(page.getByRole('tooltip')).toHaveText('I want to eat something sweet')
  await expect(page.getByRole('group', { name: 'Choose a sweet' })).toHaveCount(0)
  await release()
  await expect(page.getByRole('group', { name: 'Choose a sweet' })).toBeVisible()
  await hold(page.getByRole('button', { name: 'Candy', exact: true }))
  await expect(page.getByRole('tooltip')).toHaveText('Candy')
  await expect(page.getByLabel('Calories (optional)')).toHaveCount(0)
  await release()
  await expect(page.getByLabel('Calories (optional)')).toBeVisible()
})

test('records a meal and a food pause, then opens the food catalog', async ({ page }) => {
  await mockBaseApi(page)
  const tomato = { id: 'tomato', name: 'Tomato', owned: true, shared: false, energy: { amount: 100, unit: 'g', kcal: 18 } }
  await page.route('**/v1/food-catalog?**', (route) => fulfill(route, { items: [tomato] }))
  let meal: Record<string, unknown> | undefined
  await page.route(/\/v1\/meals(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON() as components['schemas']['MealInput']
      expect(input.items).toEqual([
        { quantity: { amount: 1, unit: 'serving' }, food: { name: 'Toast', energy: { amount: 1, unit: 'serving', kcal: 80 } } },
        { quantity: { amount: 50, unit: 'g' }, catalogItemId: tomato.id },
      ])
      meal = { id: 'meal', ...input, calories: { knownKcal: 89, complete: true }, items: [
        { ...input.items[0], calories: { knownKcal: 80, complete: true } },
        { ...input.items[1], food: tomato, calories: { knownKcal: 9, complete: true } },
      ] }
      await fulfill(route, meal, 201)
    } else await fulfill(route, { items: meal ? [meal] : [] })
  })
  let pause: components['schemas']['FoodPause'] | undefined
  await page.route(/\/v1\/food-pauses(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON() as components['schemas']['FoodPauseInput']
      expect(input).toEqual({
        startedAt: '2026-10-25T00:30:00.000Z',
        endedAt: '2026-10-25T01:30:00.000Z',
        timeZone: 'Europe/Madrid',
      })
      pause = { id: 'pause', ...input }
      await fulfill(route, pause, 201)
    } else await fulfill(route, { items: [
      ...(pause ? [pause] : []),
      { id: 'evening', startedAt: '2026-12-14T18:35:00Z', endedAt: '2026-12-15T09:25:00Z', timeZone: 'Europe/Madrid' },
    ] })
  })

  await page.goto('/')
  const quickActions = page.getByRole('button', { name: /^quick actions/i })
  await quickActions.click()
  await page.getByRole('button', { name: 'Add meal' }).click()
  const mealDialog = page.getByRole('dialog', { name: 'Add meal' })
  await mealDialog.getByLabel('Meal name (optional)').fill('Breakfast')
  await mealDialog.getByLabel('Food name').fill('Toast')
  await mealDialog.getByLabel('Calories for this amount (kcal)').fill('80')
  await mealDialog.getByRole('button', { name: 'Add another food' }).click()
  const secondFood = mealDialog.getByRole('group', { name: 'Food item 2' })
  await secondFood.getByRole('combobox', { name: 'Source' }).click()
  await page.getByRole('option', { name: 'Food catalog' }).click()
  await secondFood.getByRole('combobox', { name: 'Choose a catalog item' }).fill('Tom')
  await page.getByRole('option', { name: 'Tomato' }).click()
  await secondFood.getByLabel('Amount').fill('50')
  await mealDialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'Breakfast' })).toBeVisible()
  await expect(page.getByText('89 kcal', { exact: true })).toBeVisible()

  await quickActions.click()
  await page.getByRole('button', { name: 'Add food pause' }).click()
  const pauseDialog = page.getByRole('dialog', { name: 'Add food pause' })
  await pauseDialog.getByRole('combobox', { name: 'Time zone' }).fill('Madrid')
  await page.getByRole('option', { name: 'Europe/Madrid' }).click()
  await pauseDialog.getByLabel('Started at date').fill('29.03.26')
  await pauseDialog.getByLabel('Started at time').fill('02:30')
  await expect(pauseDialog.getByText('This time does not exist in the selected time zone.')).toBeVisible()
  await pauseDialog.getByLabel('Started at date').fill('25.10.26')
  await pauseDialog.getByLabel('Ended at date').fill('25.10.26')
  await pauseDialog.getByLabel('Ended at time').fill('02:30')
  await expect(pauseDialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  await pauseDialog.getByRole('combobox', { name: 'Started at offset' }).click()
  await page.getByRole('option', { name: /GMT\+2/ }).click()
  await pauseDialog.getByRole('combobox', { name: 'Ended at offset' }).click()
  await page.getByRole('option', { name: /GMT\+1/ }).click()
  await pauseDialog.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: '1 h', exact: true })).toBeVisible()
  await expect(page.getByText('Europe/Madrid')).toHaveCount(2)
  await expect(page.getByText(/14\.12\.26, 19:35 GMT\+1/)).toBeVisible()

  await page.getByRole('link', { name: 'Food catalog', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Tomato' })).toBeVisible()
  await expect(page.getByText('18 kcal per 100 g')).toBeVisible()
})

test('adds a weigh-in and edits a comment on an existing measurement', async ({ page }) => {
  await mockBaseApi(page)
  const imported: components['schemas']['WeighIn'] = {
    id: 'scale-record', measuredAt: '2026-12-14T06:00:00Z', weightKg: 71.2,
    composition: {}, source: 'home_assistant',
  }
  const items = [imported]
  await page.route(/\/v1\/weigh-ins(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON() as components['schemas']['WeighInInput']
      expect(input.weightKg).toBe(72.5)
      expect(input.comment).toBe('Before breakfast\nAt home')
      const created = { ...input, id: 'manual-record', source: 'manual' as const, composition: {} }
      items.unshift(created)
      await fulfill(route, created, 201)
    } else {
      const source = new URL(route.request().url()).searchParams.get('source')
      await fulfill(route, { items: source ? items.filter((item) => item.source === source) : items })
    }
  })
  await page.route('**/v1/weigh-ins/scale-record/comment', async (route) => {
    expect(route.request().method()).toBe('PUT')
    const input = route.request().postDataJSON() as components['schemas']['WeighInCommentInput']
    imported.comment = input.comment
    await fulfill(route, imported)
  })

  await page.route('**/v1/weigh-ins/manual-record/measurement', async (route) => {
    const input = route.request().postDataJSON() as components['schemas']['ManualMeasurement']
    expect(input.weightKg).toBe(73)
    expect(input.measuredAt).toMatch(/^2026-12-13T/)
    const record = items.find((item) => item.id === 'manual-record')!
    Object.assign(record, input)
    await fulfill(route, record)
  })

  await page.route('**/v1/weigh-ins/statistics?**', (route) => {
    const source = new URL(route.request().url()).searchParams.get('source')
    const matching = source ? items.filter((item) => item.source === source) : items
    const weightKg = matching.reduce((sum, item) => sum + item.weightKg, 0) / matching.length
    return fulfill(route, { items: matching.length ? [{ start: '2026-12-01', weightKg }] : [] })
  })
  let deleted = 0
  await page.route('**/v1/weigh-ins/manual-record', async (route) => {
    expect(route.request().method()).toBe('DELETE')
    deleted++
    items.splice(items.findIndex((item) => item.id === 'manual-record'), 1)
    await fulfill(route, undefined, 204)
  })

  await page.goto('/')
  await page.getByRole('link', { name: 'Weigh-ins', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Weigh-ins' })).toBeVisible()

  await page.getByRole('button', { name: 'Add weigh-in' }).click()
  const add = page.getByRole('dialog', { name: 'Add weigh-in' })
  await add.getByLabel('Weight (kg)').fill('72.5')
  await add.getByLabel('Comment (optional)').fill('Before breakfast\nAt home')
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Before breakfast At home')).toBeVisible()
  await page.getByRole('button', { name: 'Manual', exact: true }).click()
  await expect(page.getByRole('heading', { name: '71.2 kg' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Edit measurement' }).click()
  const measurement = page.getByRole('dialog', { name: 'Edit measurement' })
  await measurement.getByLabel('Weight (kg)').fill('73')
  await measurement.getByLabel('Measured at date').fill('13.12.26')
  await measurement.getByLabel('Measured at time').fill('13:00')
  await measurement.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: '73 kg' })).toBeVisible()
  await expect(page.getByText(/13\.12\.26, 13:00/)).toBeVisible()
  await expect(page.getByText('Before breakfast At home')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add weigh-in' })).toHaveCSS('height', '32px')
  await page.getByRole('button', { name: 'Months' }).click()
  await expect(page.getByRole('img', { name: /Average weight by month/ })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: 'Months', pressed: true })).toBeVisible()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  const deleteDialog = page.getByRole('dialog', { name: 'Delete weigh-in?' })
  await deleteDialog.getByRole('button', { name: 'Cancel' }).click()
  expect(deleted).toBe(0)
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await deleteDialog.getByRole('button', { name: 'Delete weigh-in' }).click()
  await expect(page.getByText('No weigh-ins recorded yet.')).toBeVisible()
  await expect(page.getByText('No weigh-ins recorded for this source.')).toBeVisible()
  expect(deleted).toBe(1)

  await page.getByRole('button', { name: 'Home Assistant', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Edit measurement' })).toHaveCount(0)

  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0)
  const scaleCard = page.getByRole('listitem').filter({ hasText: 'Home Assistant' })
  await scaleCard.getByRole('button', { name: 'Add comment' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit weigh-in comment' })
  await edit.getByLabel('Comment (optional)').fill('After a walk')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(scaleCard.getByText('After a walk')).toBeVisible()

  await scaleCard.getByRole('button', { name: 'Edit comment' }).click()
  await expect(edit.getByLabel('Comment (optional)')).toHaveValue('After a walk')
  await edit.getByLabel('Comment (optional)').clear()
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(scaleCard.getByRole('button', { name: 'Add comment' })).toBeVisible()
  await expect(scaleCard.getByText('After a walk')).toHaveCount(0)
})

test('filters the food catalog and attaches a photo to a product', async ({ page }) => {
  await mockBaseApi(page)
  const shared = { id: 'shared-food', name: 'Shared cheese', owned: false, shared: true, details: {
    nutrientsPer100g: [{ name: 'Protein', amount: 12, unit: 'g' }, { name: 'Vitamin C', amount: 2, unit: 'mg', lessThan: true }],
    ingredients: 'Milk, salt', additives: ['E300'],
  } }
  const own = { id: 'own-food', name: 'My apple', owned: true, shared: false, hasPhoto: false }
  let uploaded: components['schemas']['FoodPhoto'] | undefined
  await page.route('**/v1/food-catalog?**', (route) => {
    const scope = new URL(route.request().url()).searchParams.get('scope')
    return fulfill(route, { items: scope === 'shared' ? [shared] : scope === 'mine' ? [own] : [shared, own] })
  })
  await page.route('**/v1/food-catalog/own-food/photo', async (route) => {
    if (route.request().method() === 'PUT') {
      uploaded = route.request().postDataJSON() as components['schemas']['FoodPhoto']
      expect(uploaded.data).toMatch(/^\/9j\//)
      expect(uploaded.additional).toHaveLength(3)
      own.hasPhoto = true
      await fulfill(route, undefined, 204)
    } else await fulfill(route, uploaded)
  })

  await page.goto('/food-catalog')
  await expect(page.getByRole('heading', { name: 'Shared cheese' })).toBeVisible()
  await expect(page.getByText('Nutrition per 100 g')).toBeVisible()
  await expect(page.getByText('< 2 mg')).toBeVisible()
  await expect(page.getByText(/Milk, salt/)).toBeVisible()
  await expect(page.getByText(/E300/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'My apple' })).toBeVisible()
  await page.getByRole('button', { name: 'Shared', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Shared cheese' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'My apple' })).toHaveCount(0)
  await page.getByRole('button', { name: 'My products' }).click()
  await expect(page.getByRole('heading', { name: 'My apple' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Shared cheese' })).toHaveCount(0)
  const photo = {
    name: 'apple.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP438AAAAQBAYDFKhhdAAAAAElFTkSuQmCC', 'base64'),
  }
  await page.getByLabel('Add photo to My apple').setInputFiles([photo, ...['second.png', 'third.png', 'fourth.png'].map((name) => ({ ...photo, name }))])
  await expect(page.getByRole('button', { name: 'View photo 1 of My apple' }).getByRole('img')).toHaveCSS('filter', 'none')
  await page.getByRole('button', { name: 'View photo 2 of My apple' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('dialog').getByRole('img', { name: 'My apple' })).toHaveCSS('filter', 'none')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Table view' }).click()
  const table = page.getByRole('table', { name: 'Food catalog' })
  await expect(table.getByRole('columnheader').last()).toHaveText('Images')
  await expect(table.getByRole('img', { name: 'My apple' })).toHaveCount(3)
  await table.getByRole('button', { name: 'View photo 3 of My apple' }).click()
  await expect(page.getByRole('dialog').getByRole('img', { name: 'My apple' })).toBeVisible()
})

test('starts a food pause without an end and finishes it later', async ({ page }) => {
  await mockBaseApi(page)
  let pause: components['schemas']['FoodPause'] | undefined
  await page.route(/\/v1\/food-pauses(?:\?|$)/, async (route) => {
    if (route.request().method() === 'POST') {
      const input = route.request().postDataJSON() as components['schemas']['FoodPauseInput']
      expect(input).toEqual({ startedAt: '2026-12-15T17:51:00.000Z', timeZone: 'Europe/Madrid' })
      pause = { ...input, id: 'ongoing' }
      await fulfill(route, pause, 201)
    } else await fulfill(route, { items: pause ? [pause] : [] })
  })
  await page.route('**/v1/food-pauses/ongoing', async (route) => {
    expect(route.request().method()).toBe('PUT')
    const input = route.request().postDataJSON() as components['schemas']['CompletedFoodPauseInput']
    expect(input.endedAt).toBe('2026-12-16T07:51:00.000Z')
    pause = { ...input, id: 'ongoing' }
    await fulfill(route, pause)
  })

  await page.goto('/food-pauses')
  await page.getByRole('button', { name: /^quick actions/i }).click()
  await page.getByRole('button', { name: 'Add food pause' }).click()
  const add = page.getByRole('dialog', { name: 'Add food pause' })
  await add.getByRole('combobox', { name: 'Time zone' }).fill('Madrid')
  await page.getByRole('option', { name: 'Europe/Madrid' }).click()
  await add.getByLabel('Started at date').fill('15.12.26')
  await add.getByLabel('Started at time').fill('18:51')
  await add.getByRole('checkbox', { name: 'Still in progress' }).check()
  await add.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: 'In progress' })).toBeVisible()

  await page.getByRole('button', { name: 'Finish pause' }).click()
  const finish = page.getByRole('dialog', { name: 'Finish food pause' })
  await finish.getByLabel('Ended at date').fill('16.12.26')
  await finish.getByLabel('Ended at time').fill('08:51')
  await finish.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('heading', { name: '14 h' })).toBeVisible()
})

test('virtual tables fetch more records and retain column width and order', async ({ page }) => {
  await mockBaseApi(page)
  const offsets: number[] = []
  const records = Array.from({ length: 44 }, (_, index) => ({
    id: `meal-${index}`, name: `Meal ${index + 1}`, eatenAt: '2026-12-20T08:30:00Z',
    calories: { knownKcal: 125, complete: true }, items: [],
  }))
  await page.route('**/v1/meals?**', (route) => {
    const params = new URL(route.request().url()).searchParams
    const offset = Number(params.get('offset'))
    offsets.push(offset)
    return fulfill(route, { items: records.slice(offset, offset + Number(params.get('limit'))) })
  })

  await page.goto('/meals')
  await page.getByRole('button', { name: 'Table view' }).click()
  const table = page.getByRole('table', { name: 'Meals' })
  const scrollArea = page.getByRole('region', { name: 'Meals table scroll area' })
  await expect(table.getByRole('button', { name: 'Meal 1', exact: true })).toBeVisible()
  expect(await table.getByRole('row').count()).toBeLessThan(21)
  await scrollArea.press('End')
  await expect.poll(() => offsets).toContain(20)
  await scrollArea.press('Home')

  const resize = table.getByRole('separator', { name: 'Resize Meal', exact: true })
  await resize.focus()
  await resize.press('ArrowRight')
  await expect(resize).toHaveAttribute('aria-valuenow', '252')

  await table.getByRole('button', { name: 'Column options for Meal', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move right' }).click()
  await expect(table.getByRole('columnheader').first()).toHaveText('Eaten at')
  await page.reload()
  await expect(table.getByRole('columnheader').first()).toHaveText('Eaten at')
  await expect(resize).toHaveAttribute('aria-valuenow', '252')
  await page.getByRole('button', { name: 'Table columns' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Calories' }).click()
  await expect(page.getByRole('menuitemcheckbox', { name: 'Calories' })).toHaveAttribute('aria-checked', 'false')
  await page.keyboard.press('Escape')
  await expect(table.getByRole('columnheader', { name: /Calories/ })).toHaveCount(0)

  await table.getByRole('button', { name: 'Column options for Meal', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Move right' }).click()
  await expect(table.getByRole('columnheader')).toHaveText(['Eaten at', 'Foods', 'Meal'])
  await page.reload()
  await expect(table.getByRole('columnheader')).toHaveText(['Eaten at', 'Foods', 'Meal'])
  await expect(resize).toHaveAttribute('aria-valuenow', '252')

  await page.route('**/v1/food-catalog?**', (route) => fulfill(route, { items: [
    { id: 'food', name: 'Apple', owned: true, shared: false },
  ] }))
  await page.getByRole('link', { name: 'Food catalog' }).click()
  await page.getByRole('button', { name: 'Table view' }).click()
  const catalog = page.getByRole('table', { name: 'Food catalog' })
  await expect(catalog.getByRole('columnheader', { name: /Calories/ })).toBeVisible()
  await page.getByRole('button', { name: 'Table columns' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Type', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect(catalog.getByRole('columnheader', { name: /Type/ })).toHaveCount(0)
  await page.getByRole('link', { name: 'Meals', exact: true }).click()
  await expect(table.getByRole('columnheader')).toHaveText(['Eaten at', 'Foods', 'Meal'])
  await page.getByRole('button', { name: 'Tile view' }).click()
  await expect(page.getByRole('region', { name: 'Meals tiles' }).getByRole('heading', { name: 'Meal 1', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Table view' }).click()
  await expect(table.getByRole('columnheader')).toHaveText(['Eaten at', 'Foods', 'Meal'])
  await page.getByRole('button', { name: 'Table columns' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'Calories' }).click()
  await page.keyboard.press('Escape')
  await expect(table.getByRole('columnheader', { name: /Calories/ })).toBeVisible()
})

test('statistics reuse the activity filter and support metrics and calendar intervals', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-12-22T12:00:00Z'))
  await mockBaseApi(page)
  const requests: string[] = []
  await page.route('**/v1/activities/statistics?**', (route) => {
    const params = new URL(route.request().url()).searchParams
    requests.push(`${params.get('type')}:${params.get('interval')}`)
    const start = params.get('interval') === 'week' ? '2026-12-14' : '2026-12-18'
    return fulfill(route, { items: [
      { start, count: 2, caloriesKcal: 450, trainingDurationS: 3600, elapsedDurationS: 4200 },
      { start: '2026-12-21', count: 1, caloriesKcal: 140 },
    ] })
  })

  await page.goto('/')
  await page.getByRole('button', { name: 'Strength' }).click()
  await expect(page.getByRole('img', { name: /^Activities by day/ })).toBeVisible()
  expect(requests).toContain('strength:day')
  await page.getByRole('combobox', { name: 'Metrics' }).click()
  await expect(page.getByRole('option', { name: 'Distance' })).toHaveCount(0)
  await page.getByRole('option', { name: 'Calories burned' }).click()
  await page.getByRole('option', { name: 'Training time' }).click()
  await page.keyboard.press('Escape')
  const grouped = page.getByRole('img', { name: /^Activities, Calories burned, Training time by/ })
  await expect(grouped).toBeVisible()
  await page.getByRole('button', { name: 'Weeks' }).click()
  await expect(grouped).toHaveAttribute('aria-label', /by week/)
  expect(requests).toContain('strength:week')
  const divider = page.getByRole('separator', { name: 'Resize chart' })
  const before = Number(await divider.getAttribute('aria-valuenow'))
  await divider.press('ArrowDown')
  await expect(divider).toHaveAttribute('aria-valuenow', String(before + 16))
  await page.reload()
  await expect(page.getByRole('button', { name: 'Strength', pressed: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Weeks', pressed: true })).toBeVisible()
  await expect(divider).toHaveAttribute('aria-valuenow', String(before + 16))
  await expect(grouped).toHaveAttribute('aria-label', /by week/)
  await page.screenshot({ path: testInfo.outputPath('activity-statistics.png'), animations: 'disabled' })
  await page.goto('/statistics')
  await expect(page).toHaveURL('/')

})

test('open Weigh-ins refreshes after Home Assistant sends a measurement', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-22T12:00:00Z') })
  await mockBaseApi(page)
  let received = false
  await page.route('**/v1/weigh-ins?**', (route) => fulfill(route, { items: received ? [{
    id: 'scale-event', weightKg: 72.3, source: 'home_assistant', measuredAt: '2026-12-22T11:59:00Z', composition: {},
  }] : [] }))

  await page.goto('/weigh-ins')
  await expect(page.getByText('No weigh-ins recorded yet.')).toBeVisible()
  received = true
  await page.clock.fastForward(30_500)
  const measurement = page.getByRole('listitem').filter({ hasText: 'Home Assistant' })
  await expect(measurement.getByRole('heading', { name: '72.3 kg' })).toBeVisible()
})
