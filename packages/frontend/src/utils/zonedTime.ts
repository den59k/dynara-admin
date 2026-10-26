// Wall-clock time in a zone ↔ instants, for the native datetime-local input. It
// shows and returns a zone-less "YYYY-MM-DDTHH:mm"; the server needs to know
// which instant was meant, so the field reads and writes that wall time in the
// panel's zone (null — the browser's own).

const pad = (n: number) => String(n).padStart(2, "0")

// One formatter per zone. en-US + h23 keeps every part numeric and midnight "00".
const zoneFormats = new Map<string, Intl.DateTimeFormat>()

const zoneFormat = (tz: string): Intl.DateTimeFormat => {
  let f = zoneFormats.get(tz)
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    })
    zoneFormats.set(tz, f)
  }
  return f
}

// The zone's offset from UTC at instant `ms`, in minutes.
const offsetAt = (ms: number, tz: string | null): number => {
  if (tz == null) return -new Date(ms).getTimezoneOffset()
  const p: Record<string, string> = {}
  for (const { type, value } of zoneFormat(tz).formatToParts(ms)) p[type] = value
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute))
  return Math.round((wall - Math.floor(ms / 60_000) * 60_000) / 60_000)
}

// The zone's wall time at `ms`, as the input wants it: "YYYY-MM-DDTHH:mm".
export const toWallTime = (ms: number, tz: string | null): string => {
  const w = new Date(ms + offsetAt(ms, tz) * 60_000)
  return `${w.getUTCFullYear()}-${pad(w.getUTCMonth() + 1)}-${pad(w.getUTCDate())}T${pad(w.getUTCHours())}:${pad(w.getUTCMinutes())}`
}

const WALL_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/

// The input's wall time with the zone's offset at it appended — "…T18:00+03:00",
// which names one instant. null if `wall` isn't the input's format.
export const fromWallTime = (wall: string, tz: string | null): string | null => {
  const m = WALL_TIME.exec(wall)
  if (!m) return null
  const asUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]))
  // The offset depends on the instant, and the instant on the offset: take the
  // offset at the wall time read as UTC, then the one at the instant it gives.
  // That settles it, except inside a DST gap, where the wall time never occurs.
  const offset = offsetAt(asUtc - offsetAt(asUtc, tz) * 60_000, tz)
  const sign = offset < 0 ? "-" : "+"
  const abs = Math.abs(offset)
  return `${wall}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}
