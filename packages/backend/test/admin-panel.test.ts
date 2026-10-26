import { describe, it, expect } from "bun:test"
import { join, normalize } from "node:path"
import { Router } from "dynara"
// HTTPError is imported from the package entry to exercise the documented re-export.
import { createAdminPanel, HTTPError, resolveAssetPath } from "../src/main"

type User = { id: number; name: string }

const seedUsers = (): User[] => [
  { id: 1, name: "Alice" },
  { id: 2, name: "Bob" },
  { id: 3, name: "Carol" },
]

// Builds a dynara app with a single "users" CRUD page mounted through the
// admin panel. Returns the in-memory store and spies so tests can assert the
// page handlers were actually invoked with the decoded request data.
const buildUsersApp = () => {
  const users = seedUsers()
  const calls = {
    inserted: [] as unknown[],
    updated: [] as Array<[number, unknown]>,
    deleted: [] as number[],
    statsHits: 0,
  }

  const admin = createAdminPanel()
  admin
    .createPage({ title: "Users", path: "users" })
    .data(async ({ take, skip }) => {
      const start = skip ?? 0
      return take == null ? users.slice(start) : users.slice(start, start + take)
    })
    .count(async () => users.length)
    .primaryKey("id", "number")
    .item(async (id) => users.find((u) => u.id === id) ?? null)
    .table([
      { title: "ID", field: "id", width: 60 },
      { title: "Name", field: "name" },
    ])
    .createForm({ name: "string" }, async (data) => {
      calls.inserted.push(data)
    })
    .updateForm({ name: "string" }, async (id, data) => {
      calls.updated.push([id, data])
    })
    .onDelete(async (ids) => {
      calls.deleted.push(...ids)
    })
    .componentData("stats", async () => {
      calls.statsHits++
      return { total: users.length }
    })

  const app = new Router()
  app.register(admin)
  return { app, users, calls }
}

// Builds an app whose panel requires authentication, so the onRequest hook is
// installed for every non-/auth endpoint. The "settings" page exposes handlers
// used to assert the resolved user is threaded into page handlers.
const buildAuthApp = () => {
  const seenTokens: Array<string | null> = []
  const knownUsers: Record<string, User> = { "token-123": { id: 1, name: "root" } }

  const admin = createAdminPanel<User>()
  admin.registerAuthMethod({
    title: "Sign in",
    fields: { login: "string", password: "string" },
    onLogin: async ({ login, password }) =>
      login === "root" && password === "secret" ? { token: "token-123" } : null,
    onRequest: async (token) => {
      seenTokens.push(token)
      return knownUsers[token] ?? null
    },
  })
  admin
    .createPage({ title: "Settings", path: "settings" })
    .data(async () => [])
    // A componentData literally named "auth" — the old endsWith("/auth") check
    // would have served this without a token.
    .componentData("auth", async () => ({ ok: true }))
    .componentData("whoami", async (_args, ctx) => ctx.user)

  const app = new Router()
  app.register(admin)
  return { app, seenTokens }
}

describe("admin panel — page registry", () => {
  it("lists registered pages with path and title", async () => {
    const { app } = buildUsersApp()
    const res = await app.inject("/api/admin/pages")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([{ path: "users", title: "Users" }])
  })

  it("includes sidebar group and icon in the pages list", async () => {
    const admin = createAdminPanel()
    admin.createPage({ title: "Users", path: "users", group: "People", icon: "users" }).data(async () => [])
    admin.createPage({ title: "Home", path: "home" }).data(async () => [])
    const app = new Router()
    app.register(admin)

    const res = await app.inject("/api/admin/pages")
    expect(await res.json()).toEqual([
      { path: "users", title: "Users", group: "People", icon: "users" },
      { path: "home", title: "Home", group: undefined, icon: undefined },
    ])
  })

  it("exposes a page's metadata", async () => {
    const { app } = buildUsersApp()
    const res = await app.inject("/api/admin/pages/users")

    expect(res.status).toBe(200)
    const meta = await res.json()
    expect(meta).toMatchObject({
      title: "Users",
      path: "users",
      primaryKey: "id",
      itemAccess: true,
      allowDelete: true,
    })
    expect(meta.table).toBeDefined()
    expect(meta.createForm).toBeDefined()
    expect(meta.updateForm).toBeDefined()
  })

  it("rejects a duplicate page path", () => {
    const admin = createAdminPanel()
    admin.createPage({ title: "Users", path: "users" })
    expect(() => admin.createPage({ title: "Users again", path: "users" })).toThrow()
  })

  it("rejects a page path with characters that break the route template", () => {
    const admin = createAdminPanel()
    expect(() => admin.createPage({ title: "Bad", path: "a/b" })).toThrow()
  })
})

describe("admin panel — list & item data", () => {
  it("returns items (without a total) when no pagination is given", async () => {
    const { app } = buildUsersApp()
    const res = await app.inject("/api/admin/data/users/items")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: seedUsers() })
  })

  it("applies take/skip query params to the items", async () => {
    const { app } = buildUsersApp()
    const res = await app.inject("/api/admin/data/users/items?take=2&skip=1")

    expect(await res.json()).toEqual({
      items: [
        { id: 2, name: "Bob" },
        { id: 3, name: "Carol" },
      ],
    })
  })

  it("serves the unpaginated total from the separate count endpoint", async () => {
    const { app } = buildUsersApp()
    const res = await app.inject("/api/admin/data/users/count")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total: 3 })
  })

  it("fetches a single item and coerces the numeric primary key", async () => {
    const { app } = buildUsersApp()
    const res = await app.inject("/api/admin/data/users/items/1")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 1, name: "Alice" })
  })
})

describe("admin panel — mutations", () => {
  it("creates an item from a valid body", async () => {
    const { app, calls } = buildUsersApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/items",
      body: { name: "Dave" },
    })

    expect(res.status).toBe(200)
    expect(calls.inserted).toEqual([{ name: "Dave" }])
  })

  it("rejects a create with an invalid body", async () => {
    const { app, calls } = buildUsersApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/items",
      body: {},
    })

    expect(res.status).toBe(400)
    expect(calls.inserted).toEqual([])
  })

  it("updates an item by primary key", async () => {
    const { app, calls } = buildUsersApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/items/2",
      body: { name: "Bobby" },
    })

    expect(res.status).toBe(200)
    expect(calls.updated).toEqual([[2, { name: "Bobby" }]])
  })

  it("bulk-deletes items by id", async () => {
    const { app, calls } = buildUsersApp()
    const res = await app.inject({
      method: "DELETE",
      url: "/api/admin/data/users/items",
      body: { itemIds: [1, 3] },
    })

    expect(res.status).toBe(200)
    expect(calls.deleted).toEqual([1, 3])
  })

  it("serves registered component data", async () => {
    const { app, calls } = buildUsersApp()
    const res = await app.inject("/api/admin/data/users/component-data/stats")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ total: 3 })
    expect(calls.statsHits).toBe(1)
  })
})

describe("admin panel — component actions", () => {
  const buildActionApp = () => {
    const calls = { promoted: [] as unknown[], pinged: 0 }
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users" })
      .data(async () => [])
      .componentAction("promote", { userId: "number" }, async (data) => {
        calls.promoted.push(data)
        return { ok: true }
      })
      .componentAction("ping", async () => {
        calls.pinged++
        return { pong: true }
      })
    const app = new Router()
    app.register(admin)
    return { app, calls }
  }

  it("runs a payload action and validates the body", async () => {
    const { app, calls } = buildActionApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/component-action/promote",
      body: { userId: 7 },
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(calls.promoted).toEqual([{ userId: 7 }])
  })

  it("rejects a payload action with an invalid body", async () => {
    const { app, calls } = buildActionApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/component-action/promote",
      body: {},
    })

    expect(res.status).toBe(400)
    expect(calls.promoted).toEqual([])
  })

  it("runs a no-payload action", async () => {
    const { app, calls } = buildActionApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/component-action/ping",
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ pong: true })
    expect(calls.pinged).toBe(1)
  })
})

describe("admin panel — reference select methods", () => {
  const buildRefApp = () => {
    const users = seedUsers()
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Posts", path: "posts" })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm(
        {
          title: "string",
          authorId: {
            type: "number",
            reference: async ({ search, value }: { search?: string; value?: string }) => {
              const list =
                value != null ? users.filter((u) => u.id === Number(value)) :
                search ? users.filter((u) => u.name.toLowerCase().includes(search.toLowerCase())) :
                users
              return list.map((u) => ({ value: u.id, label: u.name }))
            },
          },
        },
        async () => {}
      )
    const app = new Router()
    app.register(admin)
    return { app }
  }

  it("replaces an inline reference method with a { method } descriptor in the schema", async () => {
    const { app } = buildRefApp()
    const res = await app.inject("/api/admin/pages/posts")
    const meta = await res.json()
    expect(meta.createForm.schema.properties.authorId.reference).toEqual({ method: "posts.create.authorId" })
  })

  it("serves reference options filtered by search", async () => {
    const { app } = buildRefApp()
    const res = await app.inject("/api/admin/select/posts.create.authorId?search=bo")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [{ value: 2, label: "Bob" }] })
  })

  it("resolves a single option by value", async () => {
    const { app } = buildRefApp()
    const res = await app.inject("/api/admin/select/posts.create.authorId?value=3")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [{ value: 3, label: "Carol" }] })
  })

  it("returns 404 for an unknown reference id", async () => {
    const { app } = buildRefApp()
    const res = await app.inject("/api/admin/select/posts.create.unknown")

    expect(res.status).toBe(404)
  })
})

describe("admin panel — relation list fields (array + reference)", () => {
  // A form with a relation-list field: an array of ids whose options come from
  // an inline reference method on the array node, with manual sorting enabled.
  const buildListApp = () => {
    const users = seedUsers()
    const inserted: unknown[] = []
    const refQueries: unknown[] = []
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Posts", path: "posts" })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm(
        {
          title: "string",
          memberIds: {
            type: "array",
            items: "number",
            label: "Members",
            sortable: true,
            reference: async (query: { search?: string; value?: string; values?: string[] }) => {
              refQueries.push(query)
              const { search, values } = query
              const list =
                values ? users.filter((u) => values.includes(String(u.id))) :
                search ? users.filter((u) => u.name.toLowerCase().includes(search.toLowerCase())) :
                users
              return list.map((u) => ({ value: u.id, label: u.name }))
            },
          },
        },
        async (data) => { inserted.push(data) }
      )
    const app = new Router()
    app.register(admin)
    return { app, inserted, refQueries }
  }

  it("serializes the array field with { method } and keeps the sortable hint", async () => {
    const { app } = buildListApp()
    const res = await app.inject("/api/admin/pages/posts")
    const meta = await res.json() as any
    const field = meta.createForm.schema.properties.memberIds
    expect(field.type).toBe("array")
    expect(field.items).toEqual({ type: "number" })
    expect(field.sortable).toBe(true)
    expect(field.reference).toEqual({ method: "posts.create.memberIds" })
  })

  it("serves the list field's reference options", async () => {
    const { app } = buildListApp()
    const res = await app.inject("/api/admin/select/posts.create.memberIds?search=al")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [{ value: 1, label: "Alice" }] })
  })

  it("passes batched values to the reference method as a string array", async () => {
    const { app, refQueries } = buildListApp()
    const res = await app.inject("/api/admin/select/posts.create.memberIds?values=3,1")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [{ value: 1, label: "Alice" }, { value: 3, label: "Carol" }] })
    expect(refQueries).toEqual([{ search: undefined, value: undefined, values: ["3", "1"] }])
  })

  it("accepts the whole id array on create, preserving its order", async () => {
    const { app, inserted } = buildListApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/posts/items",
      body: { title: "Hello", memberIds: [3, 1, 2] },
    })
    expect(res.status).toBe(200)
    expect(inserted).toEqual([{ title: "Hello", memberIds: [3, 1, 2] }])
  })

  it("rejects a non-array value for the list field", async () => {
    const { app, inserted } = buildListApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/posts/items",
      body: { title: "Hello", memberIds: "1,2" },
    })
    expect(res.status).toBe(400)
    expect(inserted).toEqual([])
  })

  it("extracts a reference declared on the items node too", async () => {
    const users = seedUsers()
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Teams", path: "teams" })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm(
        {
          memberIds: {
            type: "array",
            items: {
              type: "number",
              reference: async () => users.map((u) => ({ value: u.id, label: u.name })),
            },
          },
        },
        async () => {}
      )
    const app = new Router()
    app.register(admin)

    const meta = await (await app.inject("/api/admin/pages/teams")).json() as any
    expect(meta.createForm.schema.properties.memberIds.items.reference).toEqual({ method: "teams.create.memberIds.items" })

    const res = await app.inject("/api/admin/select/teams.create.memberIds.items")
    expect(res.status).toBe(200)
    expect((await res.json() as any).items).toHaveLength(3)
  })

  it("serializes a primitive enum array (chips) and keeps the view hint", async () => {
    const submitted: unknown[] = []
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Posts", path: "posts" })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm(
        {
          // The enum-shorthand items and the `view` annotation must survive
          // into the served schema — the frontend picks the chips/list input
          // off them.
          labels: { type: "array", items: ["featured", "pinned"], view: "list", label: "Labels" },
        },
        async (data) => { submitted.push(data) }
      )
    const app = new Router()
    app.register(admin)

    const meta = await (await app.inject("/api/admin/pages/posts")).json() as any
    const field = meta.createForm.schema.properties.labels
    expect(field.type).toBe("array")
    expect(field.items).toEqual({ type: "string", enum: ["featured", "pinned"] })
    expect(field.view).toBe("list")

    // The enum is a real assertion on each element, not only a UI hint.
    const ok = await app.inject({ method: "POST", url: "/api/admin/data/posts/items", body: { labels: ["pinned"] } })
    expect(ok.status).toBe(200)
    expect(submitted).toEqual([{ labels: ["pinned"] }])

    const bad = await app.inject({ method: "POST", url: "/api/admin/data/posts/items", body: { labels: ["nope"] } })
    expect(bad.status).toBe(400)
    expect(submitted).toHaveLength(1)
  })

  it("keeps the keyed enum display metadata (enumLabels/enumColors) in the served schema", async () => {
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Posts", path: "posts" })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm(
        {
          labels: {
            type: "array",
            items: {
              type: "string",
              enum: ["featured", "pinned"],
              // Keyed by value (reorder-safe, partial coverage allowed); the
              // frontend renders labels/colors from these, the enum still
              // validates. A raw CSS color passes through like a palette name.
              enumLabels: { featured: "Featured", pinned: "Pinned" },
              enumColors: { featured: "red", pinned: "#8B5CF6" },
            },
            label: "Labels",
          },
        },
        async () => {}
      )
    const app = new Router()
    app.register(admin)

    const meta = await (await app.inject("/api/admin/pages/posts")).json() as any
    expect(meta.createForm.schema.properties.labels.items).toEqual({
      type: "string",
      enum: ["featured", "pinned"],
      enumLabels: { featured: "Featured", pinned: "Pinned" },
      enumColors: { featured: "red", pinned: "#8B5CF6" },
    })
  })
})

describe("admin panel — editable table fields (array of object rows)", () => {
  // The row schema doubles as the column definition: each property is a
  // column, with the usual annotations (label, enum, references, `??`
  // nullability) — the compact object shorthand works for `items` too.
  const buildTableApp = () => {
    const inserted: unknown[] = []
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users" })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm(
        {
          name: "string",
          schedule: {
            type: "array",
            label: "Schedule",
            sortable: true,
            items: {
              day: { type: "string", enum: ["mon", "tue"], label: "Day" },
              from: "string",
              to: "string??",
              roomId: {
                type: "number?",
                reference: async () => [{ value: 1, label: "Main hall" }],
              },
            },
          },
        },
        async (data) => { inserted.push(data) }
      )
    const app = new Router()
    app.register(admin)
    return { app, inserted }
  }

  it("serializes the row schema as the column definition", async () => {
    const { app } = buildTableApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json() as any
    const field = meta.createForm.schema.properties.schedule
    expect(field.type).toBe("array")
    expect(field.sortable).toBe(true)
    expect(field.items.type).toBe("object")
    expect(field.items.properties.day).toEqual({ type: "string", enum: ["mon", "tue"], label: "Day" })
    expect(field.items.properties.to.nullable).toBe(true)
    expect(field.items.required).toEqual(["day", "from"])
  })

  it("extracts a reference declared inside the row schema and serves it", async () => {
    const { app } = buildTableApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json() as any
    expect(meta.createForm.schema.properties.schedule.items.properties.roomId.reference)
      .toEqual({ method: "users.create.schedule.items.roomId" })

    const res = await app.inject("/api/admin/select/users.create.schedule.items.roomId")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [{ value: 1, label: "Main hall" }] })
  })

  it("accepts an array of valid rows, preserving their order", async () => {
    const { app, inserted } = buildTableApp()
    const schedule = [
      { day: "tue", from: "10:00", to: null },
      { day: "mon", from: "09:00", to: "17:00", roomId: 1 },
    ]
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/items",
      body: { name: "Alice", schedule },
    })
    expect(res.status).toBe(200)
    expect(inserted).toEqual([{ name: "Alice", schedule }])
  })

  it("rejects a row that fails the row schema", async () => {
    const { app, inserted } = buildTableApp()
    // Missing the required `from`…
    const missing = await app.inject({ method: "POST", url: "/api/admin/data/users/items",
      body: { name: "Bob", schedule: [{ day: "mon" }] } })
    expect(missing.status).toBe(400)
    // …and a `day` outside the enum.
    const badEnum = await app.inject({ method: "POST", url: "/api/admin/data/users/items",
      body: { name: "Bob", schedule: [{ day: "sun", from: "09:00" }] } })
    expect(badEnum.status).toBe(400)
    expect(inserted).toEqual([])
  })
})

describe("admin panel — custom form field components", () => {
  const buildComponentFormApp = () => {
    const calls = { updated: [] as Array<[number, unknown]>, granted: [] as unknown[] }
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users" })
      .data(async () => [])
      .primaryKey("id", "number")
      .updateForm(
        {
          name: "string",
          // Display-only block: rendered by a custom component, never submitted.
          posts: { type: "component", label: "Posts", component: "/abs/path/UserPosts.vue" },
          // Custom input: a real type rendered by a custom component — the
          // value still validates and submits as that type.
          tags: { type: "array", items: "string", component: "/abs/path/TagsInput.vue" },
        },
        async (id, data) => { calls.updated.push([id, data]) }
      )
      // Action forms support component fields through the same pipeline.
      .action("grant", {
        title: "Grant",
        form: { amount: "number", preview: { type: "component", component: "/abs/path/Preview.vue" } },
      }, async (_id: number, data: unknown) => { calls.granted.push(data); return { message: "ok" } })
    const app = new Router()
    app.register(admin)
    return { app, calls }
  }

  it("serializes component fields with a served key instead of the file path", async () => {
    const { app } = buildComponentFormApp()
    const meta: any = await (await app.inject("/api/admin/pages/users")).json()

    const props = meta.updateForm.schema.properties
    expect(props.posts).toMatchObject({ type: "component", label: "Posts", component: "users.update.posts" })
    expect(props.tags.component).toBe("users.update.tags")
    expect(meta.actions[0].form.schema.properties.preview.component).toBe("users.action.grant.preview")
    // Server file paths must never leak into the serialized metadata.
    expect(JSON.stringify(meta)).not.toContain("/abs/path")
  })

  it("accepts an update body without the display-only field", async () => {
    const { app, calls } = buildComponentFormApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/items/1",
      body: { name: "Alice", tags: ["a", "b"] },
    })

    expect(res.status).toBe(200)
    expect(calls.updated).toEqual([[1, { name: "Alice", tags: ["a", "b"] }]])
  })

  it("still validates a custom-input field by its declared type", async () => {
    const { app, calls } = buildComponentFormApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/items/1",
      body: { name: "Alice", tags: "not-an-array" },
    })

    expect(res.status).toBe(400)
    expect(calls.updated).toEqual([])
  })

  it("runs an action whose form carries a display-only component field", async () => {
    const { app, calls } = buildComponentFormApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/actions/grant?itemId=1",
      body: { amount: 5 },
    })

    expect(res.status).toBe(200)
    expect(calls.granted).toEqual([{ amount: 5 }])
  })
})

describe("admin panel — declared actions", () => {
  const buildActionsApp = () => {
    const users = seedUsers().map((u) => ({ ...u, balance: 0 }))
    const calls = { recalculated: 0 }
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users", search: true })
      .data(async () => users)
      .primaryKey("id", "number")
      // Row action with a form — tops up a single user's balance.
      .action("topUp", { title: "Top up", icon: "add", form: { amount: "number" } }, async (id, { amount }) => {
        const user = users.find((u) => u.id === id)!
        user.balance += amount
        return { message: `+${amount}` }
      })
      // Formless row action.
      .action("reset", { title: "Reset", confirm: "Sure?" }, async (id) => {
        users.find((u) => u.id === id)!.balance = 0
        return { message: "reset" }
      })
      // Bulk action over a selection.
      .action("grant", { title: "Grant", bulk: true, form: { amount: "number" } }, async (ids: number[], { amount }) => {
        for (const id of ids) users.find((u) => u.id === id)!.balance += amount
        return { message: `granted ${ids.length}` }
      })
      // Toolbar (page-level) action, no target.
      .action("recalc", { title: "Recalc", placement: "toolbar" }, async () => {
        calls.recalculated++
        return { message: "done" }
      })
    const app = new Router()
    app.register(admin)
    return { app, users, calls }
  }

  it("advertises actions and the search flag in the page metadata", async () => {
    const { app } = buildActionsApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json()

    expect(meta.search).toBe(true)
    expect(meta.actions).toEqual([
      { name: "topUp", title: "Top up", icon: "add", kind: "row", form: { schema: expect.any(Object) }, confirm: undefined, danger: undefined },
      { name: "reset", title: "Reset", icon: undefined, kind: "row", form: undefined, confirm: "Sure?", danger: undefined },
      { name: "grant", title: "Grant", icon: undefined, kind: "bulk", form: { schema: expect.any(Object) }, confirm: undefined, danger: undefined },
      { name: "recalc", title: "Recalc", icon: undefined, kind: "toolbar", form: undefined, confirm: undefined, danger: undefined },
    ])
    // The handlers must never be serialized.
    expect(JSON.stringify(meta.actions)).not.toContain("function")
  })

  it("runs a row action with a validated form body against the coerced id", async () => {
    const { app, users } = buildActionsApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/actions/topUp?itemId=2",
      body: { amount: 500 },
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message: "+500" })
    expect(users.find((u) => u.id === 2)!.balance).toBe(500)
  })

  it("rejects a row action whose form body is invalid", async () => {
    const { app } = buildActionsApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/actions/topUp?itemId=2",
      body: { amount: "lots" },
    })

    expect(res.status).toBe(400)
  })

  it("runs a formless row action", async () => {
    const { app, users } = buildActionsApp()
    users.find((u) => u.id === 1)!.balance = 999
    const res = await app.inject({ method: "POST", url: "/api/admin/data/users/actions/reset?itemId=1" })

    expect(res.status).toBe(200)
    expect(users.find((u) => u.id === 1)!.balance).toBe(0)
  })

  it("runs a bulk action over comma-separated ids coerced to the key type", async () => {
    const { app, users } = buildActionsApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/data/users/actions/grant?itemIds=1,3",
      body: { amount: 10 },
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message: "granted 2" })
    expect(users.find((u) => u.id === 1)!.balance).toBe(10)
    expect(users.find((u) => u.id === 2)!.balance).toBe(0)
    expect(users.find((u) => u.id === 3)!.balance).toBe(10)
  })

  it("runs a toolbar action with no target", async () => {
    const { app, calls } = buildActionsApp()
    const res = await app.inject({ method: "POST", url: "/api/admin/data/users/actions/recalc" })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ message: "done" })
    expect(calls.recalculated).toBe(1)
  })

  it("omits actions and search from metadata when none are declared", async () => {
    const { app } = buildUsersApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json()

    expect(meta.actions).toBeUndefined()
    expect(meta.search).toBeUndefined()
  })
})

describe("admin panel — form dialog width", () => {
  const buildWidthApp = () => {
    const calls = { inserted: [] as unknown[], updated: [] as Array<[number, unknown]> }
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users" })
      .data(async () => seedUsers())
      .primaryKey("id", "number")
      // Options sit between the schema and the handler.
      .createForm({ name: "string" }, { width: "lg" }, async (data) => {
        calls.inserted.push(data)
      })
      .updateForm({ name: "string" }, { width: 900 }, async (id, data) => {
        calls.updated.push([id, data])
      })
      .action("topUp", { title: "Top up", form: { amount: "number" }, formWidth: "xl" }, async () => {})
      .action("note", { title: "Note", form: { text: "string" } }, async () => {})
    const app = new Router()
    app.register(admin)
    return { app, calls }
  }

  it("serializes the declared widths next to each form's schema", async () => {
    const { app } = buildWidthApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json()

    expect(meta.createForm.width).toBe("lg")
    expect(meta.updateForm.width).toBe(900)
    expect(meta.actions[0].form.width).toBe("xl")
    // No width declared → none sent; the dialog applies its own default.
    expect("width" in meta.actions[1].form).toBe(false)
  })

  it("still routes create/update to the handler given after the options", async () => {
    const { app, calls } = buildWidthApp()
    await app.inject({ method: "POST", url: "/api/admin/data/users/items", body: { name: "Dave" } })
    await app.inject({ method: "POST", url: "/api/admin/data/users/items/2", body: { name: "Bobby" } })

    expect(calls.inserted).toEqual([{ name: "Dave" }])
    expect(calls.updated).toEqual([[2, { name: "Bobby" }]])
  })

  it("leaves the width out when a form is declared without options", async () => {
    const { app } = buildUsersApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json()

    expect("width" in meta.createForm).toBe(false)
    expect("width" in meta.updateForm).toBe(false)
  })

  it("rejects an unknown width at configuration time", () => {
    const page = () => createAdminPanel().createPage({ path: "users" }).primaryKey("id", "number")

    expect(() => page().createForm({ name: "string" }, { width: "huge" as any }, async () => {}))
      .toThrow(`Invalid form width "huge" in users createForm`)
    expect(() => page().updateForm({ name: "string" }, { width: -1 }, async () => {}))
      .toThrow("Invalid form width -1 in users updateForm")
    expect(() => page().action("a", { title: "A", form: { n: "number" }, formWidth: "full" as any }, async () => {}))
      .toThrow(`Invalid form width "full" in users action "a"`)
  })
})

describe("admin panel — filters", () => {
  const buildFilterApp = () => {
    let received: ListOptionsShape | null = null
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users" })
      .filters({
        role: { type: "string?", options: [{ value: "user", label: "User" }] },
        minBalance: "number?",
        createdAfter: "date?",
      })
      .data(async (options) => {
        received = options as ListOptionsShape
        return []
      })
    const app = new Router()
    app.register(admin)
    return { app, getReceived: () => received }
  }
  type ListOptionsShape = { filter?: Record<string, any> }

  it("advertises the filter schema in the page metadata (references stripped, no required)", async () => {
    const { app } = buildFilterApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json()

    expect(meta.filters).toBeDefined()
    expect(meta.filters.schema.properties.role).toBeDefined()
    expect(meta.filters.schema.properties.minBalance).toBeDefined()
    // Filters are apply-if-set — no field is required.
    expect(meta.filters.schema.required).toBeUndefined()
  })

  it("parses, validates and decodes the filter query param", async () => {
    const { app, getReceived } = buildFilterApp()
    const filter = JSON.stringify({ role: "user", minBalance: 100, createdAfter: "2023-01-15T00:00:00.000Z" })
    const res = await app.inject(`/api/admin/data/users/items?filter=${encodeURIComponent(filter)}`)

    expect(res.status).toBe(200)
    const got = getReceived()!.filter!
    expect(got.role).toBe("user")
    expect(got.minBalance).toBe(100)
    // The date field is decoded to a JS Date.
    expect(got.createdAfter).toBeInstanceOf(Date)
  })

  it("accepts a partial filter and omits absent keys", async () => {
    const { app, getReceived } = buildFilterApp()
    await app.inject(`/api/admin/data/users/items?filter=${encodeURIComponent(JSON.stringify({ role: "user" }))}`)

    const got = getReceived()!.filter!
    expect(got.role).toBe("user")
    expect("minBalance" in got).toBe(false)
  })

  it("leaves filter undefined when the param is absent", async () => {
    const { app, getReceived } = buildFilterApp()
    await app.inject("/api/admin/data/users/items")

    expect(getReceived()!.filter).toBeUndefined()
  })

  it("rejects a filter whose value violates the schema", async () => {
    const { app } = buildFilterApp()
    const bad = JSON.stringify({ minBalance: "lots" })
    const res = await app.inject(`/api/admin/data/users/items?filter=${encodeURIComponent(bad)}`)

    expect(res.status).toBe(400)
  })

  it("rejects a malformed (non-JSON) filter param", async () => {
    const { app } = buildFilterApp()
    const res = await app.inject("/api/admin/data/users/items?filter=%7Bnot-json")

    expect(res.status).toBe(400)
  })

  it("omits filters from metadata when none are declared", async () => {
    const { app } = buildUsersApp()
    const meta = await (await app.inject("/api/admin/pages/users")).json()
    expect(meta.filters).toBeUndefined()
  })
})

describe("admin panel — access control", () => {
  type RoleUser = { role: "admin" | "viewer" }
  const buildAccessApp = () => {
    const admin = createAdminPanel<RoleUser>()
    admin.registerAuthMethod({
      fields: { login: "string", password: "string" },
      onLogin: async ({ login }) => ({ token: login }),
      onRequest: async (token) => (token === "admin" || token === "viewer" ? { role: token } : null),
    })
    const isAdmin = (u: RoleUser) => u.role === "admin"
    // Whole-page gate.
    admin
      .createPage({ title: "Secrets", path: "secrets", access: isAdmin })
      .data(async () => [{ id: 1 }])
      .primaryKey("id", "number")
    // Granular gate: everyone reads, only admins write/delete.
    admin
      .createPage({ title: "Posts", path: "posts", access: { write: isAdmin, delete: isAdmin } })
      .data(async () => [])
      .primaryKey("id", "number")
      .createForm({ title: "string" }, async () => {})
      .updateForm({ title: "string" }, async () => {})
      .onDelete(async () => {})
      .action("publish", { title: "Publish" }, async () => ({ message: "ok" }))
    const app = new Router()
    app.register(admin)
    return { app }
  }
  const as = (role: string) => ({ headers: { Authorization: `Bearer ${role}` } })

  it("filters the sidebar by the read facet", async () => {
    const { app } = buildAccessApp()
    const adminPages = await (await app.inject({ url: "/api/admin/pages", ...as("admin") })).json()
    const viewerPages = await (await app.inject({ url: "/api/admin/pages", ...as("viewer") })).json()

    expect(adminPages.map((p: any) => p.path).sort()).toEqual(["posts", "secrets"])
    // The viewer can't read Secrets, so it's hidden.
    expect(viewerPages.map((p: any) => p.path)).toEqual(["posts"])
  })

  it("403s a read-gated page's data and metadata for a denied user", async () => {
    const { app } = buildAccessApp()
    expect((await app.inject({ url: "/api/admin/data/secrets/items", ...as("admin") })).status).toBe(200)
    expect((await app.inject({ url: "/api/admin/data/secrets/items", ...as("viewer") })).status).toBe(403)
    expect((await app.inject({ url: "/api/admin/pages/secrets", ...as("viewer") })).status).toBe(403)
  })

  it("lets a read-only user read but omits write/delete affordances from metadata", async () => {
    const { app } = buildAccessApp()
    const meta = await (await app.inject({ url: "/api/admin/pages/posts", ...as("viewer") })).json()

    expect((await app.inject({ url: "/api/admin/data/posts/items", ...as("viewer") })).status).toBe(200)
    expect(meta.createForm).toBeUndefined()
    expect(meta.updateForm).toBeUndefined()
    expect(meta.allowDelete).toBeUndefined()
    expect(meta.actions).toBeUndefined()
  })

  it("exposes the full affordances to a writer", async () => {
    const { app } = buildAccessApp()
    const meta = await (await app.inject({ url: "/api/admin/pages/posts", ...as("admin") })).json()

    expect(meta.createForm).toBeDefined()
    expect(meta.updateForm).toBeDefined()
    expect(meta.allowDelete).toBe(true)
    expect(meta.actions).toHaveLength(1)
  })

  it("enforces write and delete facets on the mutation routes", async () => {
    const { app } = buildAccessApp()
    const create = { method: "POST", url: "/api/admin/data/posts/items", body: { title: "x" } }
    const del = { method: "DELETE", url: "/api/admin/data/posts/items", body: { itemIds: [1] } }
    const action = { method: "POST", url: "/api/admin/data/posts/actions/publish" }

    expect((await app.inject({ ...create, ...as("viewer") })).status).toBe(403)
    expect((await app.inject({ ...create, ...as("admin") })).status).toBe(200)
    expect((await app.inject({ ...del, ...as("viewer") })).status).toBe(403)
    expect((await app.inject({ ...del, ...as("admin") })).status).toBe(200)
    expect((await app.inject({ ...action, ...as("viewer") })).status).toBe(403)
    expect((await app.inject({ ...action, ...as("admin") })).status).toBe(200)
  })
})

describe("admin panel — dashboard", () => {
  const buildDashApp = () => {
    let statHits = 0
    const admin = createAdminPanel()
    admin.dashboard([
      { type: "stat", title: "Users", icon: "users", link: "users", data: async () => { statHits++; return { value: 42 } } },
      { type: "component", title: "Chart", span: 2, component: "/abs/path/Chart.vue", data: async () => ({ points: [1, 2, 3] }) },
      { type: "component", title: "Static", component: "/abs/path/Static.vue" },
    ])
    const app = new Router()
    app.register(admin)
    return { app, getStatHits: () => statHits }
  }

  it("lists widget descriptors with hasData and a component key", async () => {
    const { app } = buildDashApp()
    const widgets: any = await (await app.inject("/api/admin/dashboard")).json()

    expect(widgets).toHaveLength(3)
    expect(widgets[0]).toMatchObject({ type: "stat", title: "Users", icon: "users", link: "users", hasData: true })
    expect(widgets[1]).toMatchObject({ type: "component", title: "Chart", span: 2, hasData: true })
    // Component .vue files are registered under a dashboard-qualified key.
    expect(widgets[1].component).toBe("dashboard__1__Chart.vue")
    expect(widgets[2]).toMatchObject({ type: "component", title: "Static", hasData: false })
  })

  it("serves a widget's server-resolved data", async () => {
    const { app, getStatHits } = buildDashApp()
    const stat = await app.inject("/api/admin/dashboard/0/data")
    expect(stat.status).toBe(200)
    expect(await stat.json()).toEqual({ value: 42 })
    expect(getStatHits()).toBe(1)

    const comp = await app.inject("/api/admin/dashboard/1/data")
    expect(await comp.json()).toEqual({ points: [1, 2, 3] })
  })

  it("404s data for a widget with no resolver or an unknown index", async () => {
    const { app } = buildDashApp()
    expect((await app.inject("/api/admin/dashboard/2/data")).status).toBe(404)
    expect((await app.inject("/api/admin/dashboard/99/data")).status).toBe(404)
  })

  it("omits the dashboard routes when no widgets are configured", async () => {
    const admin = createAdminPanel()
    admin.createPage({ title: "X", path: "x" }).data(async () => [])
    const app = new Router()
    app.register(admin)
    expect((await app.inject("/api/admin/dashboard")).status).toBe(404)
  })
})

describe("static asset path resolution", () => {
  const dir = normalize("/srv/app/frontend")
  const prefix = "/admin/assets/"

  it("resolves a valid asset path inside the directory", () => {
    expect(resolveAssetPath(dir, "/admin/assets/chunk.js", prefix)).toBe(join(dir, "chunk.js"))
  })

  it("resolves nested asset paths", () => {
    expect(resolveAssetPath(dir, "/admin/assets/vendor/vue.js", prefix)).toBe(join(dir, "vendor", "vue.js"))
  })

  it("rejects a parent-directory traversal", () => {
    expect(resolveAssetPath(dir, "/admin/assets/../secret", prefix)).toBeNull()
  })

  it("rejects percent-encoded traversal", () => {
    expect(resolveAssetPath(dir, "/admin/assets/%2e%2e/secret", prefix)).toBeNull()
  })

  it("rejects an absolute path", () => {
    expect(resolveAssetPath(dir, "/admin/assets//etc/passwd", prefix)).toBeNull()
  })

  it("rejects malformed percent-encoding", () => {
    expect(resolveAssetPath(dir, "/admin/assets/%zz", prefix)).toBeNull()
  })

  it("rejects an empty asset path", () => {
    expect(resolveAssetPath(dir, "/admin/assets/", prefix)).toBeNull()
  })
})

describe("admin panel — the served page", () => {
  // The panel installs its UI routes into the raw Bun route map (Bun serves
  // those directly), so they are read from there — `inject` only walks dynara's
  // own table. The first inject is what settles the plugin's registration.
  const serve = async (options: string | Parameters<typeof createAdminPanel>[0] = {}) => {
    const admin = createAdminPanel(typeof options === "string" ? { title: options } : options)
    admin.createPage({ title: "Users", path: "users" }).data(async () => [])
    const app = new Router()
    app.register(admin)
    await app.inject("/api/admin/pages")
    const serveIndex = (app as any).routes["/admin"] as () => Response
    return await serveIndex().text()
  }

  it("names the browser tab after the panel", async () => {
    // Before the bundle runs — so a slow load shows the panel's name, not the
    // placeholder the frontend was built with.
    expect(await serve("Acme Admin")).toContain("<title>Acme Admin</title>")
  })

  it("falls back to the default name", async () => {
    expect(await serve()).toContain("<title>Dynara Admin</title>")
  })

  it("escapes a name that would otherwise break out of the tag", async () => {
    const html = await serve('Acme & Co <script>alert(1)</script>')
    expect(html).toContain("<title>Acme &amp; Co &lt;script&gt;alert(1)&lt;/script&gt;</title>")
    expect(html).not.toContain("<title>Acme & Co <script>")
  })

  it("hands the panel's time zone to the frontend", async () => {
    expect(await serve({ tz: "Europe/Moscow" })).toContain('window.__DYNARA_TZ__="Europe/Moscow"')
  })

  it("leaves dates to the browser's zone when no tz is set", async () => {
    expect(await serve()).toContain("window.__DYNARA_TZ__=null")
  })

  // An unset locale stays null rather than "en": the UI still falls back to
  // English, but dates and numbers keep the browser's own regional format.
  it("hands the locale over only when one is set", async () => {
    expect(await serve({ locale: "ru" })).toContain('window.__DYNARA_LOCALE__="ru"')
    expect(await serve()).toContain("window.__DYNARA_LOCALE__=null")
  })
})

describe("admin panel — time zone option", () => {
  it("accepts UTC and IANA names", () => {
    expect(() => createAdminPanel({ tz: "UTC" })).not.toThrow()
    expect(() => createAdminPanel({ tz: "America/New_York" })).not.toThrow()
  })

  // At startup, not in an administrator's browser after deploy.
  it("rejects an unknown zone when the panel is created, naming it", () => {
    expect(() => createAdminPanel({ tz: "Mars/Base" })).toThrow(/Mars\/Base/)
  })
})

describe("admin panel — file uploads", () => {
  const buildUploadApp = () => {
    const stored: Array<{ name: string, size: number, field?: string }> = []
    const admin = createAdminPanel()
    admin
      .createPage({ title: "Users", path: "users" })
      .data(async () => [])
      .upload(async (file, ctx) => {
        stored.push({ name: file.name, size: file.size, field: ctx.field })
        return `/files/${file.name}`
      })
    const app = new Router()
    app.register(admin)
    return { app, stored }
  }

  it("stores an uploaded file via the handler and returns its url", async () => {
    const { app, stored } = buildUploadApp()
    const form = new FormData()
    form.append("file", new File(["hello"], "avatar.png", { type: "image/png" }))
    form.append("field", "avatar")

    const res = await app.inject({ method: "POST", url: "/api/admin/data/users/upload", body: form })

    expect(res.status).toBe(200)
    // `value` is what the field stores; `url` is its src either way. See
    // file-fields.test.ts for the structured-result form.
    expect(await res.json()).toEqual({ value: "/files/avatar.png", url: "/files/avatar.png" })
    expect(stored).toEqual([{ name: "avatar.png", size: 5, field: "avatar" }])
  })

  it("rejects an upload with no file", async () => {
    const { app } = buildUploadApp()
    const res = await app.inject({ method: "POST", url: "/api/admin/data/users/upload", body: new FormData() })

    expect(res.status).toBe(400)
  })
})

describe("admin panel — list options parsing", () => {
  const buildOptionsApp = () => {
    let received: unknown = null
    const admin = createAdminPanel()
    admin.createPage({ title: "Users", path: "users" }).data(async (options) => {
      received = options
      return []
    })
    const app = new Router()
    app.register(admin)
    return { app, getReceived: () => received }
  }

  it("parses sortField/sortDir into a sort object", async () => {
    const { app, getReceived } = buildOptionsApp()
    await app.inject("/api/admin/data/users/items?take=10&skip=5&sortField=name&sortDir=desc")

    expect(getReceived()).toMatchObject({
      take: 10,
      skip: 5,
      sort: { field: "name", dir: "desc" },
    })
  })

  it("defaults an unknown sort direction to desc and passes search through", async () => {
    const { app, getReceived } = buildOptionsApp()
    await app.inject("/api/admin/data/users/items?sortField=name&search=bob")

    expect(getReceived()).toMatchObject({
      sort: { field: "name", dir: "desc" },
      search: "bob",
    })
  })

  it("omits sort when no sortField is given", async () => {
    const { app, getReceived } = buildOptionsApp()
    await app.inject("/api/admin/data/users/items")

    expect((getReceived() as { sort?: unknown }).sort).toBeUndefined()
  })
})

describe("admin panel — basePath configuration", () => {
  const buildPanelApp = () => {
    const admin = createAdminPanel({ basePath: "/panel" })
    admin.createPage({ title: "Users", path: "users" }).data(async () => [])
    const app = new Router()
    app.register(admin)
    return app
  }

  it("serves the API under the derived base", async () => {
    const app = buildPanelApp()
    const res = await app.inject("/api/panel/pages")

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual([{ path: "users", title: "Users" }])
  })

  it("no longer serves the default /api/admin base", async () => {
    const app = buildPanelApp()
    const res = await app.inject("/api/admin/pages")

    expect(res.status).toBe(404)
  })

  it("normalizes a base path without a leading slash", async () => {
    const admin = createAdminPanel({ basePath: "panel/" })
    admin.createPage({ title: "Users", path: "users" }).data(async () => [])
    const app = new Router()
    app.register(admin)

    const res = await app.inject("/api/panel/data/users/items")
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ items: [] })
  })
})

describe("admin panel — authentication", () => {
  it("blocks protected endpoints when no token is sent", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject("/api/admin/pages")

    expect(res.status).toBe(403)
  })

  it("serves the auth config without a token", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject("/api/admin/auth")

    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.title).toBe("Sign in")
    expect(body.fields).toBeTruthy()
  })

  it("does not exempt other paths that merely end in /auth", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject("/api/admin/data/settings/component-data/auth")

    expect(res.status).toBe(403)
  })

  it("issues a token for valid credentials", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/auth",
      body: { login: "root", password: "secret" },
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ token: "token-123" })
  })

  it("returns 401 for invalid credentials", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject({
      method: "POST",
      url: "/api/admin/auth",
      body: { login: "root", password: "nope" },
    })

    expect(res.status).toBe(401)
  })

  it("grants access and strips the Bearer prefix before onRequest", async () => {
    const { app, seenTokens } = buildAuthApp()
    const res = await app.inject({
      url: "/api/admin/pages",
      headers: { Authorization: "Bearer token-123" },
    })

    expect(res.status).toBe(200)
    expect(seenTokens.at(-1)).toBe("token-123")
  })

  it("returns 401 when onRequest resolves to no user", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject({
      url: "/api/admin/pages",
      headers: { Authorization: "token-456" },
    })

    expect(res.status).toBe(401)
  })

  it("threads the authenticated user into page handlers", async () => {
    const { app } = buildAuthApp()
    const res = await app.inject({
      url: "/api/admin/data/settings/component-data/whoami",
      headers: { Authorization: "Bearer token-123" },
    })

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: 1, name: "root" })
  })
})
