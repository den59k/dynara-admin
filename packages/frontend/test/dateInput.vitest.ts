import { describe, it, expect, afterEach } from "vitest"
import { mount } from "@vue/test-utils"
import VDateInput from "../src/components/inputs/VDateInput.vue"
import { configureDisplay } from "../src/utils/display"

// What dynara's `date` type accepts on the wire (dynara/src/utils.ts, DATE_PATTERN).
const DYNARA_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:\d{2})?)?$/

const shown = (modelValue: unknown, datetime = true) =>
  (mount(VDateInput, { props: { modelValue: modelValue as any, datetime } }).find("input").element as HTMLInputElement).value

const typed = async (raw: string, datetime = true) => {
  const wrapper = mount(VDateInput, { props: { modelValue: null, datetime } })
  await wrapper.find("input").setValue(raw)
  return wrapper.emitted("update:modelValue")!.at(-1)![0] as string
}

// The native datetime-local input speaks zone-less wall time; the field shows
// and reads it in the panel's zone, and sends the instant that was meant.
describe("datetime field in the panel's zone", () => {
  // 15 March 21:30 UTC — 16 March 00:30 in Moscow.
  const ms = Date.UTC(2024, 2, 15, 21, 30)

  afterEach(() => configureDisplay({ locale: null, tz: null }))

  it("shows a stored instant as the zone's wall time", () => {
    configureDisplay({ locale: null, tz: "Europe/Moscow" })
    expect(shown(ms)).toBe("2024-03-16T00:30")
    expect(shown(new Date(ms).toISOString())).toBe("2024-03-16T00:30")
  })

  it("sends what was typed with the zone's offset — an instant dynara reads as meant", async () => {
    configureDisplay({ locale: null, tz: "Europe/Moscow" })
    const sent = await typed("2024-03-16T00:30")
    expect(sent).toBe("2024-03-16T00:30+03:00")
    expect(sent).toMatch(DYNARA_DATE)
    expect(new Date(sent).getTime()).toBe(ms)
  })

  it("uses the offset in force on that date", async () => {
    configureDisplay({ locale: null, tz: "America/New_York" })
    expect(await typed("2024-07-01T12:00")).toBe("2024-07-01T12:00-04:00")
    expect(await typed("2024-01-15T12:00")).toBe("2024-01-15T12:00-05:00")
  })

  it("shows what it sent as what was typed", async () => {
    configureDisplay({ locale: null, tz: "America/New_York" })
    expect(shown(await typed("2024-11-03T08:15"))).toBe("2024-11-03T08:15")
  })

  it("uses the browser's zone when the panel sets none", async () => {
    const local = new Date(2024, 6, 1, 12, 0).getTime()
    expect(new Date(await typed("2024-07-01T12:00")).getTime()).toBe(local)
    expect(shown(local)).toBe("2024-07-01T12:00")
  })

  it("shows a zone-less string as it is", () => {
    configureDisplay({ locale: null, tz: "Europe/Moscow" })
    expect(shown("2024-03-16T00:30")).toBe("2024-03-16T00:30")
  })

  it("leaves a date-only field a calendar date", async () => {
    configureDisplay({ locale: null, tz: "Europe/Moscow" })
    expect(shown("2024-03-16", false)).toBe("2024-03-16")
    expect(await typed("2024-03-16", false)).toBe("2024-03-16")
  })
})
