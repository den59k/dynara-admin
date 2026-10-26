// The locale and time zone the panel shows values in — table cells, template
// columns and date fields alike. The backend injects them from
// `createAdminPanel({ locale, tz })` (see serve-frontend.ts); main.ts applies
// them once at startup.

import { setDefaults } from 'itomori'

export type DisplaySettings = {
  // null — not set: the browser's own regional format.
  locale: string | null
  // IANA zone (or "UTC"); null — the browser's own zone.
  tz: string | null
}

export const display: DisplaySettings = { locale: null, tz: null }

export const configureDisplay = (next: DisplaySettings): void => {
  // Template columns render through itomori, which needs a concrete locale:
  // with none set, the one Intl resolves for this browser.
  setDefaults({
    locale: next.locale ?? new Intl.DateTimeFormat().resolvedOptions().locale,
    timeZone: next.tz ?? "local",
  })
  display.locale = next.locale
  display.tz = next.tz
}
