import { describe, it, expect, afterEach } from "vitest"
import { mount, type VueWrapper } from "@vue/test-utils"
import { nextTick } from "vue"
import VSelectInput from "../src/components/inputs/VSelectInput.vue"

// While the dropdown is open, a scrim over the page catches clicks outside it.
// The control itself must stay out from under it: the search box is a real text
// field — a text cursor, a click that places the caret — not a picture of one.
describe("select dropdown and its scrim", () => {
  const options = [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]
  let wrapper: VueWrapper<any>

  const scrim = () => document.querySelector<HTMLElement>(".v-select-input__scrim")

  const openSelect = async () => {
    wrapper = mount(VSelectInput, { props: { options, modelValue: null }, attachTo: document.body })
    const control = wrapper.find(".v-select-input__control")
    ;(control.element as HTMLElement).getBoundingClientRect = () =>
      ({ left: 10, top: 20, right: 210, bottom: 56, width: 200, height: 36, x: 10, y: 20, toJSON() {} }) as DOMRect
    await control.trigger("click")
    await nextTick()
    return control
  }

  afterEach(() => wrapper?.unmount())

  it("leaves a hole in the scrim exactly over the control", async () => {
    await openSelect()
    const clip = scrim()!.style.clipPath
    expect(clip).toContain("evenodd")
    expect(clip).toContain("10px 20px")
    expect(clip).toContain("210px 56px")
  })

  it("keeps the search box focused and the dropdown open when it is clicked", async () => {
    await openSelect()
    const search = wrapper.find(".v-select-input__search")
    expect(document.activeElement).toBe(search.element)
    await search.trigger("click")
    expect(scrim()).not.toBeNull()
  })

  it("closes when the control's own chrome is clicked again", async () => {
    const control = await openSelect()
    await control.trigger("click")
    expect(scrim()).toBeNull()
  })

  it("doesn't close on Enter in the search box", async () => {
    await openSelect()
    await wrapper.find(".v-select-input__search").trigger("keydown", { key: "Enter" })
    expect(scrim()).not.toBeNull()
  })

  it("still closes on a press anywhere else", async () => {
    await openSelect()
    scrim()!.dispatchEvent(new Event("pointerdown"))
    await nextTick()
    expect(scrim()).toBeNull()
  })
})
