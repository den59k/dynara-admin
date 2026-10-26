// Pure cell-formatting helpers shared by the table renderer. Kept out of the
// .vue SFC so they can be unit-tested directly.

import { fileNameOf } from './fileValue'
import { display } from './display'

export type ColumnType = "text" | "boolean" | "date" | "badge" | "image" | "money"

// Intl formatters in the panel's locale and zone, built once per key: creating
// one costs ~10 µs, using one well under 1 µs — per cell, that is the table.
const formats = new Map<string, Intl.DateTimeFormat | Intl.NumberFormat>()

const cachedFormat = <F extends Intl.DateTimeFormat | Intl.NumberFormat>(key: string, make: () => F): F => {
  const k = `${display.locale}|${display.tz}|${key}`
  let f = formats.get(k)
  if (!f) {
    f = make()
    formats.set(k, f)
  }
  return f as F
}

// The same parts `toLocaleString()` / `toLocaleDateString()` show.
const dateFormat = (withTime: boolean) => cachedFormat(`date|${withTime}`, () =>
  new Intl.DateTimeFormat(display.locale ?? undefined, {
    timeZone: display.tz ?? undefined,
    year: 'numeric', month: 'numeric', day: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: 'numeric', second: 'numeric' } : {}),
  }))

const numberFormat = (currency?: string) => cachedFormat(`number|${currency ?? ''}`, () =>
  new Intl.NumberFormat(display.locale ?? undefined, currency ? { style: 'currency', currency } : {}))

export type FormatColumn = {
  type?: ColumnType
  format?: "date" | "datetime"
  currency?: string
  colors?: Record<string, string>
  labels?: Record<string, string>
}

// A value's entry in a column's `colors` / `labels`, by its text. Own keys only:
// a value such as "constructor" must not find what every object inherits.
const entryOf = (map: Record<string, string> | undefined, value: any): string | undefined => {
  const key = String(value)
  return map && Object.hasOwn(map, key) ? map[key] : undefined
}

// The text a value reads as: its label, or the value itself.
export const labelOf = (value: any, col: FormatColumn): string => entryOf(col.labels, value) ?? String(value)

// Named badge colors → hex; an unknown name is used verbatim as a CSS color, so
// callers can also pass `#rrggbb` directly.
export const BADGE_COLORS: Record<string, string> = {
  red: '#DE3D5D', green: '#2ecc71', blue: '#3B82F6', yellow: '#F59E0B',
  orange: '#FB923C', purple: '#8B5CF6', gray: '#6B7280', grey: '#6B7280',
}

// A palette name resolved to its hex — or the input verbatim, so any raw CSS
// color passes through. Shared by badges and the select inputs' chips/dots.
export const resolveColor = (name: string): string => BADGE_COLORS[name] ?? name

// The color a badge value resolves to (or the neutral default).
export const badgeColor = (value: any, col: FormatColumn): string => {
  const name = entryOf(col.colors, value)
  if (!name) return 'var(--text-secondary-color)'
  return resolveColor(name)
}

// True when a value should render as the muted "—" placeholder.
export const isEmptyValue = (value: any): boolean => value == null || value === ''

// Formats text / date / money cells to a display string. boolean / badge / image
// are handled by the template (they need markup), not here.
export const formatValue = (value: any, col: FormatColumn): string => {
  // An upload field's value in a plain column: show the file, not "[object
  // Object]". (A column that wants the picture declares `type: "image"`.)
  if (value && typeof value === 'object' && typeof (value as any).src === 'string') {
    return fileNameOf(value)
  }
  // A labelled value reads as its label, whatever the column's type.
  const label = entryOf(col.labels, value)
  if (label !== undefined) return label
  if (col.type === 'date') {
    const date = value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))
    if (isNaN(date.getTime())) return String(value)
    return dateFormat(col.format === 'datetime').format(date)
  }
  if (col.type === 'money') {
    const num = Number(value)
    if (isNaN(num)) return String(value)
    return numberFormat(col.currency).format(num)
  }
  return String(value)
}
