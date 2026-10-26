import { describe, it, expect, afterEach } from "vitest"
import { mount } from "@vue/test-utils"
import { formatValue, badgeColor, resolveColor, isEmptyValue } from "../src/utils/formatCell"
import { configureDisplay } from "../src/utils/display"
import VTable from "../src/components/VTable.vue"

// Intl separates groups and the currency sign with no-break spaces.
const spaced = (s: string) => s.replace(/\s/g, " ")

describe("formatValue", () => {
  it("stringifies plain values", () => {
    expect(formatValue(42, {})).toBe("42")
    expect(formatValue("hi", { type: "text" })).toBe("hi")
  })

  it("formats a money value with a currency symbol", () => {
    // Locale-independent assertions: the amount and currency code are present.
    const out = formatValue(1500, { type: "money", currency: "USD" })
    expect(out).toMatch(/1[,.\s]?500/)
    expect(out).toMatch(/\$|USD/)
  })

  it("formats money without a currency as a grouped number", () => {
    expect(formatValue(1000000, { type: "money" })).toMatch(/1[,.\s]000[,.\s]000/)
  })

  it("passes a non-numeric money value through unchanged", () => {
    expect(formatValue("N/A", { type: "money", currency: "USD" })).toBe("N/A")
  })

  it("formats a date from epoch millis", () => {
    const millis = Date.UTC(2023, 0, 15)
    const out = formatValue(millis, { type: "date" })
    // The exact format is locale-dependent, but the year must appear.
    expect(out).toContain("2023")
  })

  it("includes the time for a datetime column", () => {
    const millis = Date.UTC(2023, 0, 15, 13, 30)
    const dateOnly = formatValue(millis, { type: "date", format: "date" })
    const dateTime = formatValue(millis, { type: "date", format: "datetime" })
    expect(dateTime.length).toBeGreaterThan(dateOnly.length)
  })

  it("names the file when an upload field lands in a plain column", () => {
    expect(formatValue({ src: "/files/report.pdf", size: 12 }, {})).toBe("report.pdf")
  })

  it("passes an unparseable date through unchanged", () => {
    expect(formatValue("not-a-date", { type: "date" })).toBe("not-a-date")
  })
})

// The panel's `locale` and `tz` (injected by the backend, applied by main.ts).
describe("locale and time zone", () => {
  // 15 March 21:30 UTC — already 16 March in Moscow.
  const ms = Date.UTC(2024, 2, 15, 21, 30)

  afterEach(() => configureDisplay({ locale: null, tz: null }))

  it("formats dates in the panel's locale and zone", () => {
    configureDisplay({ locale: "ru", tz: "Europe/Moscow" })
    expect(formatValue(ms, { type: "date", format: "datetime" })).toBe("16.03.2024, 00:30:00")
    expect(formatValue(ms, { type: "date" })).toBe("16.03.2024")
  })

  it("formats an English panel's dates the English way", () => {
    configureDisplay({ locale: "en", tz: "UTC" })
    expect(formatValue(ms, { type: "date", format: "datetime" })).toBe("3/15/2024, 9:30:00 PM")
  })

  it("keeps the browser's own date format when the panel sets no locale", () => {
    configureDisplay({ locale: null, tz: "UTC" })
    expect(formatValue(ms, { type: "date", format: "datetime" }))
      .toBe(new Date(ms).toLocaleString(undefined, { timeZone: "UTC" }))
  })

  it("formats money in the panel's locale", () => {
    configureDisplay({ locale: "ru", tz: null })
    expect(spaced(formatValue(800, { type: "money", currency: "RUB" }))).toBe("800,00 ₽")
    expect(spaced(formatValue(1000000, { type: "money" }))).toBe("1 000 000")
  })

  it("applies them to template columns too", () => {
    configureDisplay({ locale: "ru", tz: "Europe/Moscow" })
    const columns = [{ title: "When", template: '{date(ts, "D MMMM, HH:mm")} · {currency(p, RUB)}' }]
    const wrapper = mount(VTable as any, { props: { data: [{ ts: ms, p: 800 }], columns } })
    expect(spaced(wrapper.find(".v-table__text").text())).toBe("16 марта, 00:30 · 800,00 ₽")
  })
})

// A field column may carry a template: the template is what shows, the field is
// what it sorts by and what decides an empty cell.
describe("field column with a template", () => {
  const columns = [{ title: "When", field: "ts", sortable: true, template: "{date(ts, DD.MM.YYYY)}" }]

  afterEach(() => configureDisplay({ locale: null, tz: null }))

  it("shows the template", () => {
    configureDisplay({ locale: null, tz: "UTC" })
    const wrapper = mount(VTable as any, { props: { data: [{ ts: Date.UTC(2024, 2, 15, 21, 30) }], columns } })
    expect(wrapper.find(".v-table__text").text()).toBe("15.03.2024")
  })

  it("sorts by the field", async () => {
    const wrapper = mount(VTable as any, { props: { data: [{ ts: 0 }], columns } })
    const header = wrapper.find(".v-table__sortable")
    expect(header.exists()).toBe(true)
    await header.trigger("click")
    expect(wrapper.emitted("update:sort")?.[0]).toEqual([{ field: "ts", dir: "asc" }])
  })

  it("shows the placeholder when the field is empty", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ ts: null }], columns } })
    expect(wrapper.find(".v-table__empty").exists()).toBe(true)
  })
})

// `labels` maps a stored value to the text shown, as `colors` maps it to a
// color: `.data()` returns the code, the column decides how it reads.
describe("column labels", () => {
  it("shows the label of a value in a plain column", () => {
    expect(formatValue("single", { labels: { single: "Разовое" } })).toBe("Разовое")
  })

  it("shows a value without a label as it is", () => {
    expect(formatValue("other", { labels: { single: "Разовое" } })).toBe("other")
  })

  it("matches non-string values by their text", () => {
    expect(formatValue(2, { labels: { "2": "Средняя" } })).toBe("Средняя")
  })

  it("doesn't take what every object inherits for a label or a color", () => {
    expect(formatValue("constructor", { labels: { paid: "Оплачен" } })).toBe("constructor")
    expect(badgeColor("toString", { colors: { paid: "green" } })).toBe("var(--text-secondary-color)")
  })

  const badge = (data: any[], extra: object = {}) => mount(VTable as any, {
    props: {
      data,
      columns: [{
        title: "Status", field: "status", type: "badge" as const,
        labels: { paid: "Оплачен", pending: "Ждёт оплаты" },
        colors: { paid: "green" },
        ...extra,
      }],
    },
  })

  it("labels a badge, its color still keyed by the value", () => {
    const pill = badge([{ status: "paid" }]).find(".v-table__badge")
    expect(pill.text()).toBe("Оплачен")
    expect(pill.attributes("style")).toContain("#2ecc71")
  })

  it("labels each pill of an array value", () => {
    const pills = badge([{ status: ["paid", "pending", "new"] }]).findAll(".v-table__badge")
    expect(pills.map((p) => p.text())).toEqual(["Оплачен", "Ждёт оплаты", "new"])
  })

  it("gives way to a template on the same column", () => {
    const cell = badge([{ status: "paid" }], { type: undefined, template: "[{status}]" }).find(".v-table__text")
    expect(cell.text()).toBe("[paid]")
  })
})

describe("badgeColor", () => {
  it("resolves a named color to its hex", () => {
    expect(badgeColor("admin", { colors: { admin: "red" } })).toBe("#DE3D5D")
  })

  it("uses an unknown color name verbatim (e.g. hex)", () => {
    expect(badgeColor("x", { colors: { x: "#123456" } })).toBe("#123456")
  })

  it("falls back to the neutral color when the value has no mapping", () => {
    expect(badgeColor("other", { colors: { admin: "red" } })).toBe("var(--text-secondary-color)")
  })
})

describe("resolveColor", () => {
  it("maps palette names to their hex and passes raw CSS colors through", () => {
    expect(resolveColor("purple")).toBe("#8B5CF6")
    expect(resolveColor("#FF0000")).toBe("#FF0000")
  })
})

// The badge column accepts array values (e.g. an enum-chips field): one pill
// per element, colored through the same `colors` record a form field's
// `enumColors` uses.
describe("badge column array rendering", () => {
  const columns = [{ title: "Labels", field: "labels", type: "badge" as const, colors: { featured: "red" } }]

  it("renders one pill per array element", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ labels: ["featured", "pinned"] }], columns } })
    expect(wrapper.findAll(".v-table__badge").map((p) => p.text())).toEqual(["featured", "pinned"])
  })

  it("still renders a scalar value as a single pill", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ labels: "featured" }], columns } })
    expect(wrapper.findAll(".v-table__badge")).toHaveLength(1)
  })

  it("renders the empty placeholder for an empty array", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ labels: [] }], columns } })
    expect(wrapper.findAll(".v-table__badge")).toHaveLength(0)
    expect(wrapper.find(".v-table__empty").exists()).toBe(true)
  })
})

// An image column may hold either upload-field spelling. The structure's
// `previewSrc` is a thumbnail the handler generated — exactly what a cell wants.
describe("image column", () => {
  const columns = [{ title: "Cover", field: "cover", type: "image" as const }]
  const src = (data: any[]) => mount(VTable as any, { props: { data, columns } }).find(".v-table__image").attributes("src")

  it("renders a bare url", () => {
    expect(src([{ cover: "/files/a.png" }])).toBe("/files/a.png")
  })

  it("prefers the thumbnail of a structured value", () => {
    expect(src([{ cover: { src: "/files/a.png", previewSrc: "/files/thumb.png" } }])).toBe("/files/thumb.png")
    expect(src([{ cover: { src: "/files/a.png" } }])).toBe("/files/a.png")
  })

  it("shows the placeholder rather than a broken image when there's nothing to render", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ cover: { src: "/files/report.pdf" } }], columns } })
    expect(wrapper.find(".v-table__image").exists()).toBe(false)
    expect(wrapper.find(".v-table__empty").exists()).toBe(true)
  })

  // A gallery holds several pictures, so the same column renders a strip.
  it("renders a gallery as thumbnails, capped with a counter", () => {
    const gallery = ["/a.png", "/b.png", "/c.png", "/d.png", "/e.png"].map((src) => ({ src }))
    const wrapper = mount(VTable as any, { props: { data: [{ cover: gallery }], columns } })

    expect(wrapper.findAll(".v-table__image").map((i) => i.attributes("src"))).toEqual(["/a.png", "/b.png", "/c.png"])
    expect(wrapper.find(".v-table__more").text()).toBe("+2")
  })

  it("shows no counter when the gallery fits", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ cover: [{ src: "/a.png" }] }], columns } })

    expect(wrapper.findAll(".v-table__image")).toHaveLength(1)
    expect(wrapper.find(".v-table__more").exists()).toBe(false)
  })

  it("shows the placeholder for an empty gallery", () => {
    const wrapper = mount(VTable as any, { props: { data: [{ cover: [] }], columns } })

    expect(wrapper.find(".v-table__empty").exists()).toBe(true)
  })
})

describe("isEmptyValue", () => {
  it("treats null, undefined and empty string as empty", () => {
    expect(isEmptyValue(null)).toBe(true)
    expect(isEmptyValue(undefined)).toBe(true)
    expect(isEmptyValue("")).toBe(true)
  })

  it("treats 0 and false as present", () => {
    expect(isEmptyValue(0)).toBe(false)
    expect(isEmptyValue(false)).toBe(false)
  })
})
