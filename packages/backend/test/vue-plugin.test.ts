import { describe, it, expect, afterAll } from "bun:test"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { VuePlugin } from "../../plugins/vue-plugin"

// Custom components (page components, dashboard widgets, form fields) are compiled by this plugin,
// the way components.ts does it: browser ESM, vue left external, styles injected inline.
const dir = mkdtempSync(join(tmpdir(), "vue-plugin-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const compile = async (name: string, source: string) => {
  const file = join(dir, name)
  writeFileSync(file, source)
  const res = await Bun.build({
    entrypoints: [file],
    external: ["vue", "vue-router", "dynara-admin/ui"],
    target: "browser",
    format: "esm",
    plugins: [VuePlugin({ inlineStyles: true })],
  })
  if (!res.success) throw new Error(res.logs.join("\n"))
  return await res.outputs[0]!.text()
}

describe("vue plugin — scoped styles", () => {
  it("gives a component with scoped styles the scope id its CSS is written against", async () => {
    const code = await compile("Scoped.vue", `
<template><div class="box">hi</div></template>
<script setup lang="ts">
const n = 1
</script>
<style scoped>
.box { color: red; }
</style>
`)
    // The CSS is scoped to an attribute…
    const attr = /\.box\[(data-v-[0-9a-f]+)\]/.exec(code)?.[1]
    expect(attr).toBeDefined()
    // …which the runtime stamps on the elements only from the component's __scopeId.
    expect(code).toMatch(new RegExp(`__scopeId\\s*=\\s*"${attr}"`))
  })

  it("leaves a component without scoped styles unscoped", async () => {
    const code = await compile("Plain.vue", `
<template><div class="box">hi</div></template>
<script setup lang="ts">
const n = 1
</script>
<style>
.box { color: red; }
</style>
`)
    expect(code).toContain(".box {")
    expect(code).not.toContain("__scopeId")
  })
})
