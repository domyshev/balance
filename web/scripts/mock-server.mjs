import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

const port = Number(process.argv[2])
if (port !== 5005 && port !== 5015) throw new Error('Use mock port 5005 or 5015')

const email = 'demo@example.test'
const user = { id: randomUUID(), email, displayName: 'Demo User', role: 'user' }
const cookie = `health_mock_${port}`
const sessions = new Map()
const now = new Date()
const sampleTime = (hoursAgo) => new Date(now.getTime() - hoursAgo * 3_600_000).toISOString()
const oats = {
  id: randomUUID(), name: 'Rolled oats', shared: true, owned: true,
  energy: { amount: 100, unit: 'g', kcal: 370 },
}
const activities = [
  { id: randomUUID(), name: 'Morning walk', type: 'walking', startedAt: sampleTime(2),
    timezone: 'Europe/Madrid', distanceM: 3200, durationS: 2400, caloriesKcal: 180 },
  { id: randomUUID(), name: 'Pool swim', type: 'swimming', startedAt: sampleTime(74),
    timezone: 'Europe/Madrid', distanceM: 1500, durationS: 1800, elapsedDurationS: 2100, caloriesKcal: 300 },
  { id: randomUUID(), name: 'Strength session', type: 'strength', startedAt: sampleTime(120),
    timezone: 'Europe/Madrid', durationS: 1500, caloriesKcal: 200 },
]
const records = {
  'food-catalog': [oats],
  'food-pauses': [{ id: randomUUID(), startedAt: sampleTime(16), endedAt: sampleTime(3), timeZone: 'Europe/Madrid' }],
  'weigh-ins': [
    { id: randomUUID(), measuredAt: sampleTime(4), weightKg: 72.4, composition: {}, source: 'manual' },
    { id: randomUUID(), measuredAt: sampleTime(28), weightKg: 72.1, composition: {}, source: 'home_assistant' },
  ],
  'help-notes': [],
  meals: [],
}
const activityFields = new Map()
const photos = new WeakMap()

function resolvePortion({ food, quantity, catalogItemId }) {
  const snapshot = food ?? records['food-catalog'].find(({ id }) => id === catalogItemId)
  if (!snapshot?.name || !quantity?.amount) throw new Error('A food and a positive quantity are required')
  const { energy, recipe, name } = snapshot
  const resolvedRecipe = recipe && { yield: recipe.yield, ingredients: recipe.ingredients.map(resolvePortion) }
  const calories = resolvedRecipe
    ? totalCalories(resolvedRecipe.ingredients)
    : { knownKcal: energy?.kcal ?? 0, complete: Boolean(energy) }
  const basis = resolvedRecipe?.yield ?? energy
  const compatible = basis?.unit === quantity.unit
  return {
    food: { name, energy, recipe: resolvedRecipe }, quantity, catalogItemId,
    calories: compatible
      ? { knownKcal: calories.knownKcal * quantity.amount / basis.amount, complete: calories.complete }
      : { knownKcal: 0, complete: false },
  }
}

function totalCalories(items) {
  return {
    knownKcal: items.reduce((total, item) => total + item.calories.knownKcal, 0),
    complete: items.every((item) => item.calories.complete),
  }
}

function journalRecord(collection, input, id) {
  switch (collection) {
    case 'food-catalog':
      if (!input.name) throw new Error('Food name is required')
      return {
        shared: false, ...input, id, owned: true,
        recipe: input.recipe && { yield: input.recipe.yield, ingredients: input.recipe.ingredients.map(resolvePortion) },
      }
    case 'meals': {
      if (!input.eatenAt || !input.items?.length) throw new Error('Meal time and foods are required')
      const items = input.items.map(resolvePortion)
      return { id, name: input.name || 'Meal', eatenAt: input.eatenAt, items, calories: totalCalories(items) }
    }
    case 'food-pauses':
      if (!input.startedAt || !input.timeZone || (input.endedAt && Date.parse(input.endedAt) <= Date.parse(input.startedAt))) {
        throw new Error('A valid start, time zone and optional end are required')
      }
      return { ...input, id }
    case 'weigh-ins':
      if (!input.measuredAt || !(input.weightKg > 0)) throw new Error('Measurement time and weight are required')
      return { ...input, composition: {}, source: 'manual', id }
    case 'help-notes':
      if (!input.note) throw new Error('A note is required')
      return { id, note: input.note, createdAt: new Date().toISOString() }
  }
}

records.meals.push(journalRecord('meals', {
  name: 'Oatmeal', eatenAt: sampleTime(3), items: [{ catalogItemId: oats.id, quantity: { amount: 50, unit: 'g' } }],
}, randomUUID()))

async function readJson(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > 5 * 1024 * 1024) throw new Error('Request is too large')
    chunks.push(chunk)
  }
  const input = JSON.parse(Buffer.concat(chunks).toString())
  if (!input || Array.isArray(input) || typeof input !== 'object') throw new Error('A JSON object is required')
  return input
}

function send(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  response.end(body === undefined ? undefined : JSON.stringify(body))
}

function failure(response, status, code, message) {
  send(response, status, { error: { code, message } })
}

function listRecords(items, query) {
  const search = query.get('q')?.toLowerCase()
  const scope = query.get('scope')
  const source = query.get('source')
  const limit = Number(query.get('limit') ?? 50)
  const offset = Number(query.get('offset') ?? 0)
  return items.filter((item) =>
    (!search || item.name?.toLowerCase().includes(search)) &&
    (scope !== 'mine' || item.owned) &&
    (scope !== 'shared' || item.shared) &&
    (!source || item.source === source)
  ).slice(offset, offset + limit)
}

function calendarBucket(query) {
  const interval = query.get('interval') || 'day'
  if (!['day', 'week', 'month'].includes(interval)) throw new Error('Invalid statistics interval')
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: query.get('timeZone') || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' })
  return (time) => {
    const date = new Date(`${format.format(new Date(time))}T00:00:00Z`)
    if (interval === 'month') date.setUTCDate(1)
    if (interval === 'week') date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7)
    return date.toISOString().slice(0, 10)
  }
}

function listWeighInStatistics(items, query) {
  const bucketStart = calendarBucket(query)
  const source = query.get('source')
  const weights = new Map()
  for (const { measuredAt, weightKg, source: itemSource } of items) {
    if (source && source !== itemSource) continue
    const start = bucketStart(measuredAt)
    const bucket = weights.get(start) ?? { sum: 0, count: 0 }
    bucket.sum += weightKg
    bucket.count++
    weights.set(start, bucket)
  }
  return [...weights].sort(([a], [b]) => a.localeCompare(b))
    .map(([start, { sum, count }]) => ({ start, weightKg: sum / count }))
}

function listActivityStatistics(items, query) {
  const bucketStart = calendarBucket(query)
  const buckets = new Map()
  for (const activity of items) {
    const start = bucketStart(activity.startedAt)
    const bucket = buckets.get(start) ?? { start, count: 0 }
    bucket.count++
    for (const [key, value] of Object.entries({
      caloriesKcal: activity.caloriesKcal,
      trainingDurationS: activity.movingDurationS ?? activity.durationS,
      elapsedDurationS: activity.elapsedDurationS ?? activity.durationS,
      distanceM: activity.distanceM || undefined,
    })) {
      if (value !== undefined) bucket[key] = (bucket[key] ?? 0) + value
    }
    buckets.set(start, bucket)
  }
  return [...buckets.values()].sort((a, b) => a.start.localeCompare(b.start))
}

async function handlePhoto(request, response, record) {
  if (!record) return failure(response, 404, 'not_found', 'Food or meal item not found')
  if (request.method === 'GET') {
    const photo = photos.get(record)
    if (!photo) return failure(response, 404, 'not_found', 'No photos attached')
    return send(response, 200, photo)
  }
  if (request.method === 'PUT') {
    const photo = await readJson(request)
    if (typeof photo.data !== 'string' || !photo.data) throw new Error('A cover photo is required')
    photos.set(record, photo)
    record.hasPhoto = true
    return send(response, 204)
  }
  if (request.method === 'DELETE') {
    photos.delete(record)
    delete record.hasPhoto
    return send(response, 204)
  }
  return failure(response, 405, 'method_not_allowed', 'Unsupported photo operation')
}

function signIn(response, account) {
  const session = randomUUID()
  sessions.set(session, account)
  response.setHeader('Set-Cookie', `${cookie}=${session}; Path=/; HttpOnly; SameSite=Strict`)
}

async function handle(request, response) {
  const { pathname, searchParams } = new URL(request.url, 'http://127.0.0.1')
  const { method } = request
  if (method === 'GET' && ['/health/live', '/health/ready'].includes(pathname)) {
    return send(response, 200, { status: 'ok' })
  }
  if (method === 'POST' && pathname === '/__mock/login') {
    if (request.headers.origin !== `http://127.0.0.1:${port - 5}`) {
      return failure(response, 403, 'invalid_origin', 'Open the local mock frontend to sign in')
    }
    const input = await readJson(request)
    if (typeof input.email !== 'string' || input.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(input.email)) {
      return failure(response, 400, 'invalid_request', 'Enter a valid email address')
    }
    signIn(response, { ...user, email: input.email })
    return send(response, 204)
  }
  if (method === 'POST' && pathname === '/v1/auth/request-code') {
    return send(response, 202, { status: 'accepted' })
  }
  if (method === 'POST' && pathname === '/v1/auth/verify-code') {
    const input = await readJson(request)
    if (input.email !== email || input.code !== '123456') {
      return failure(response, 401, 'invalid_code', 'Use the documented demo credentials')
    }
    signIn(response, user)
    return send(response, 200, user)
  }

  const session = request.headers.cookie?.split(/;\s*/).find((part) => part.startsWith(`${cookie}=`))?.slice(cookie.length + 1)
  const account = sessions.get(session)
  if (!account) {
    return failure(response, 401, 'unauthorized', 'Sign in with the demo account')
  }
  if (method === 'POST' && pathname === '/v1/auth/logout') {
    sessions.delete(session)
    response.setHeader('Set-Cookie', `${cookie}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`)
    return send(response, 204)
  }

  const [, prefix, collection, id, action, position, childAction] = pathname.split('/')
  if (prefix !== 'v1') return failure(response, 404, 'not_found', pathname)
  if (method === 'GET') {
    if (pathname === '/v1/me') return send(response, 200, account)
    if (pathname === '/v1/assistant/history') return send(response, 200, { enabled: false, turns: [], nextCursor: null })
    if (pathname === '/v1/integrations/garmin') return send(response, 200, { status: 'not_connected' })
    if (pathname === '/v1/api-tokens') return send(response, 200, { items: [] })
    if (pathname === '/v1/activity-field-settings') return send(response, 200, { items: [...activityFields.values()] })
    if (collection === 'activities') {
      const type = searchParams.get('type')
      const items = activities.filter((activity) => !type || type.split(',').includes(activity.type))
      if (!id) return send(response, 200, { items, nextCursor: '' })
      if (id === 'statistics') return send(response, 200, { items: listActivityStatistics(items, searchParams) })
      const activity = activities.find((item) => item.id === id)
      if (activity && !action) return send(response, 200, activity)
      if (activity && ['laps', 'swim-lengths'].includes(action)) return send(response, 200, { items: [] })
    }
  }
  if (method === 'POST' && pathname === '/v1/activity-field-settings') {
    const input = await readJson(request)
    activityFields.set(`${input.type}/${input.view}`, input)
    return send(response, 200, { items: [...activityFields.values()] })
  }

  const items = Object.hasOwn(records, collection) ? records[collection] : undefined
  if (!items) return failure(response, 501, 'not_implemented', 'This operation is unavailable in the mock API')
  if (collection === 'weigh-ins' && id === 'statistics' && method === 'GET') {
    return send(response, 200, { items: listWeighInStatistics(items, searchParams) })
  }
  if (!id && method === 'GET') return send(response, 200, { items: listRecords(items, searchParams) })
  if (!id && method === 'POST') {
    const record = journalRecord(collection, await readJson(request), randomUUID())
    items.unshift(record)
    return send(response, 201, record)
  }

  const index = items.findIndex((item) => item.id === id)
  if (index < 0) return failure(response, 404, 'not_found', 'Record not found')
  const record = items[index]
  if (collection === 'food-catalog' || collection === 'meals') {
    if (action === 'photo') return handlePhoto(request, response, record)
    if (childAction === 'photo') {
      const portions = collection === 'meals' && action === 'items' ? record.items
        : collection === 'food-catalog' && action === 'ingredients' ? record.recipe?.ingredients : undefined
      return handlePhoto(request, response, portions?.[Number(position)])
    }
  }
  if (!action && method === 'GET') return send(response, 200, record)
  if (!action && method === 'DELETE') {
    items.splice(index, 1)
    return send(response, 204)
  }
  if (method === 'PUT') {
    if (collection === 'food-catalog' && action === 'details') {
      record.details = await readJson(request)
      return send(response, 200, record)
    }
    if (collection === 'weigh-ins' && action === 'comment') {
      const { comment } = await readJson(request)
      record.comment = comment
      return send(response, 200, record)
    }
    if (collection === 'weigh-ins' && action === 'measurement') {
      if (record.source !== 'manual') return failure(response, 403, 'forbidden', 'Only manual weigh-ins can be edited')
      const { measuredAt, weightKg } = await readJson(request)
      journalRecord(collection, { measuredAt, weightKg }, id)
      Object.assign(record, { measuredAt, weightKg })
      return send(response, 200, record)
    }
    if (!action) {
      items[index] = journalRecord(collection, await readJson(request), id)
      return send(response, 200, items[index])
    }
  }

  return failure(response, 501, 'not_implemented', 'This operation is unavailable in the mock API')
}

createServer((request, response) => {
  handle(request, response).catch((error) => failure(response, 400, 'invalid_request', error.message))
}).listen(port, '127.0.0.1', () => {
  console.log(`Mock API: http://127.0.0.1:${port} (email-only sign-in through the mock frontend)`)
})
