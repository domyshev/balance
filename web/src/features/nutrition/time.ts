export const deviceTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

function clockParts(timeZone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  })
}

function clockValue(time: Date, formatter: Intl.DateTimeFormat) {
  const parts = Object.fromEntries(formatter.formatToParts(time).map(({ type, value }) => [type, value]))
  return `${(parts.year ?? '').padStart(4, '0')}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}

export function localDateTime(time: Date, timeZone: string) {
  return clockValue(time, clockParts(timeZone)).slice(0, 16)
}

export function localTimeOptions(value: string, timeZone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return []
  const wallTime = new Date(`${value}:00Z`).getTime()
  if (!Number.isFinite(wallTime)) return []
  const formatter = clockParts(timeZone)
  const day = 86_400_000
  // Check offsets on both sides of the time so a repeated clock time has both options.
  const offsets = new Set([-day, 0, day].map((delta) => {
    const sample = wallTime + delta
    return Date.parse(`${clockValue(new Date(sample), formatter)}Z`) - sample
  }))
  return [...offsets]
    .map((offset) => new Date(wallTime - offset))
    .filter((time) => clockValue(time, formatter) === `${value}:00`)
    .sort((a, b) => a.getTime() - b.getTime())
    .map((time) => time.toISOString())
}

export function displayDateTime(instant: string, timeZone = deviceTimeZone) {
  const options = { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset' } as const
  try {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone }).format(new Date(instant))
  } catch {
    return new Intl.DateTimeFormat(undefined, { ...options, timeZone: 'UTC' }).format(new Date(instant))
  }
}
