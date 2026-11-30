import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { mount, flushPromises, RouterLinkStub } from "@vue/test-utils"
import { reactive } from "vue"
import { resetRequestCache } from "vuesix"

const currentRoute = reactive({ value: { fullPath: "/" } })
vi.mock("vue-router", () => ({ useRouter: () => ({ currentRoute, push: vi.fn() }) }))

const pages = vi.hoisted(() => ({
  list: [] as { path: string; title: string; group?: string; icon?: string }[],
}))
vi.mock("../src/api/dataApi", () => ({ dataApi: { getPages: vi.fn(async () => pages.list) } }))

import AppSidebar from "../src/components/AppSidebar.vue"

const mountSidebar = async () => {
  const wrapper = mount(AppSidebar, { global: { stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  return wrapper
}

const links = (wrapper: Awaited<ReturnType<typeof mountSidebar>>) =>
  wrapper.findAllComponents(RouterLinkStub).map(link => ({ to: link.props("to"), text: link.text() }))

// The menu proper: the sidebar's own entries, without the panel's name above them.
const render = async () => {
  const wrapper = await mountSidebar()
  return wrapper.findAllComponents(RouterLinkStub)
    .filter(link => link.element.parentElement?.classList.contains("app-sidebar"))
    .map(link => ({ to: link.props("to"), text: link.text() }))
}

beforeEach(() => {
  // useRequest keeps the page list per request function across mounts.
  resetRequestCache()
  pages.list = [
    { path: "users", title: "Users" },
    { path: "posts", title: "Posts", group: "Content" },
  ]
})

afterEach(() => {
  delete (window as any).__DYNARA_DASHBOARD__
})

describe("AppSidebar", () => {
  it("leads with a link to the dashboard when the home page is one", async () => {
    // The backend sets this when widgets are configured and no page claims "/".
    ;(window as any).__DYNARA_DASHBOARD__ = true

    expect(await render()).toEqual([
      { to: "/", text: "Home" },
      { to: "/users", text: "Users" },
      { to: "/posts", text: "Posts" },
    ])
  })

  it("adds nothing without a dashboard", async () => {
    // A page configured as "/" is the home page and is already in the list;
    // the bare welcome placeholder is not worth a menu entry.
    pages.list.unshift({ path: "", title: "Overview" })

    expect(await render()).toEqual([
      { to: "/", text: "Overview" },
      { to: "/users", text: "Users" },
      { to: "/posts", text: "Posts" },
    ])
  })

  it("opens the home page from the panel's name", async () => {
    // Whatever "/" is — a dashboard, a page or the welcome placeholder. The name
    // shows twice: in the mobile top bar and at the head of the sidebar.
    for (const dashboard of [false, true]) {
      if (dashboard) (window as any).__DYNARA_DASHBOARD__ = true
      const wrapper = await mountSidebar()

      expect(links(wrapper).filter(link => link.text === "Dynara Admin")).toEqual([
        { to: "/", text: "Dynara Admin" },
        { to: "/", text: "Dynara Admin" },
      ])
      expect(wrapper.find(".app-topbar").findComponent(RouterLinkStub).exists()).toBe(true)
      expect(wrapper.find(".app-sidebar > h3").findComponent(RouterLinkStub).exists()).toBe(true)
      wrapper.unmount()
    }
  })
})
