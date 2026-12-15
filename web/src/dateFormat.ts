function parts(instant: Date, timeZone?: string) {
  const format = (zone?: string) => new Intl.DateTimeFormat('en-GB-u-nu-latn', {
    timeZone: zone, day: '2-digit', month: '2-digit', year: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'shortOffset',
  }).formatToParts(instant)
  try {
    return Object.fromEntries(format(timeZone).map(({ type, value }) => [type, value]))
  } catch {
    return Object.fromEntries(format('UTC').map(({ type, value }) => [type, value]))
  }
}

export function formatDate(instant: Date) {
  const { day, month, year } = parts(instant)
  return `${day}.${month}.${year}`
}

export function formatDateTime(instant: Date, timeZone?: string, includeOffset = false) {
  const { day, month, year, hour, minute, timeZoneName } = parts(instant, timeZone)
  return `${day}.${month}.${year}, ${hour}:${minute}${includeOffset ? ` ${timeZoneName}` : ''}`
}
