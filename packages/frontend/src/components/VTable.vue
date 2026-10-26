<template>
  <div class="v-table" :style="gridStyle">
    <div class="v-table__header">
      <div v-if="checkable" @click.stop="selectAllClick">
        <div class="v-checkbox__icon light" :class="{ active: checkedItems.size > 0 }">
          <VIcon v-if="checkedItems.size < data.length" icon="minus" />
          <VIcon v-else icon="check" />
        </div>
      </div>
      <div
        v-for="(col, i) in columns"
        :key="i"
        :class="{ 'v-table__sortable': isSortable(col) }"
        @click="isSortable(col) && toggleSort(col as FieldColumn<T>)"
      >
        {{ col.title }}
        <VIcon v-if="sortIcon(col)" class="v-table__sort-icon" :icon="sortIcon(col)!" />
      </div>
    </div>
    <component
      v-for="(item, index) in data"
      :key="itemKey ? (item as any)[itemKey] : index"
      :is="rowComponent ?? 'div'"
      v-bind="rowProps ? rowProps(item as T) : undefined"
      class="v-table__row"
      @click="$emit('itemclick', item)"
      @contextmenu="$emit('itemcontext', $event, item)"
    >
      <div v-if="checkable" @click.stop="checkItem(item)">
        <div class="v-checkbox__icon light" :class="{ active: checkedItems.has(item) }">
          <VIcon icon="check" />
        </div>
      </div>
      <template v-for="(col, i) in columns" :key="i">
        <div
          v-if="isFieldColumn(col)"
          class="v-table__cell"
          :class="{ 'v-table__cell--fit': col.type === 'badge' || col.type === 'image' }"
        >
          <template v-if="cellValue(item, col) == null || cellValue(item, col) === ''">
            <span class="v-table__empty">—</span>
          </template>
          <template v-else-if="col.type === 'boolean'">
            <VIcon
              class="v-table__bool"
              :class="cellValue(item, col) ? 'v-table__bool--true' : 'v-table__bool--false'"
              :icon="cellValue(item, col) ? 'check' : 'close'"
            />
          </template>
          <template v-else-if="col.type === 'badge'">
            <span v-if="badgeValues(item, col).length === 0" class="v-table__empty">—</span>
            <span
              v-for="v in badgeValues(item, col)"
              :key="String(v)"
              class="v-table__badge"
              :style="badgeStyle(v, col)"
            >{{ labelOf(v, col) }}</span>
          </template>
          <!-- The value is a bare src, an upload field's structure (whose
               `previewSrc` is exactly what a cell wants), or a gallery's array
               of either — which renders as a strip of thumbnails. -->
          <template v-else-if="col.type === 'image'">
            <span v-if="imageSrcs(item, col).length === 0" class="v-table__empty">—</span>
            <img
              v-for="(src, n) in imageSrcs(item, col).slice(0, IMAGE_CELL_LIMIT)"
              :key="n"
              class="v-table__image"
              :src="src"
              alt=""
            />
            <span v-if="imageSrcs(item, col).length > IMAGE_CELL_LIMIT" class="v-table__more">
              +{{ imageSrcs(item, col).length - IMAGE_CELL_LIMIT }}
            </span>
          </template>
          <span v-else-if="col.template" class="v-table__text">{{ getTemplateRenderer(col.template)(item as any) }}</span>
          <span v-else class="v-table__text">{{ formatValue(cellValue(item, col), col) }}</span>
        </div>
        <div v-else-if="isTemplateColumn(col)">
          <span class="v-table__text">{{ getTemplateRenderer(col.template)(item as any) }}</span>
        </div>
        <div v-else-if="isMenuColumn(col)" class="v-table__actions">
          <VMenu :items="rowMenuItems(col, item)" />
        </div>
        <div v-else-if="isActionColumn(col)" class="v-table__actions">
          <VButton flat small @click.stop="col.onClick(itemKey ? (item as any)[itemKey] : item)">
            <VIcon v-if="col.icon" :icon="col.icon" />
            <span v-if="col.text">{{ col.text }}</span>
          </VButton>
        </div>
      </template>
    </component>
  </div>
</template>

<script lang="ts" setup generic="T">
import { type CSSProperties, computed, reactive, watch } from 'vue'
import { compileTemplate } from 'itomori'
import VIcon from './VIcon.vue'
import VButton from './VButton.vue'
import VMenu, { type MenuItem } from './VMenu.vue'
import { badgeColor, formatValue, labelOf } from '../utils/formatCell'
import { previewSrcOf } from '../utils/fileValue'

const props = defineProps<{
  data: T[]
  columns: TableColumn<T>[]
  itemKey?: string
  rowComponent?: string
  rowProps?: (obj: T) => Record<string, any>
  checkable?: boolean
  checked?: T[]
  sort?: SortState
}>()

const emit = defineEmits<{
  itemclick: [item: T]
  itemcontext: [event: MouseEvent, item: T]
  'update:checked': [items: T[]]
  'update:sort': [sort: SortState | undefined]
}>()

const isFieldColumn = (col: TableColumn<T>): col is FieldColumn<T> => 'field' in col
const isTemplateColumn = (col: TableColumn<T>): col is TemplateColumn<T> => 'template' in col
const isMenuColumn = (col: TableColumn<T>): col is MenuColumn<T> => 'menu' in col
const isActionColumn = (col: TableColumn<T>): col is ActionColumn<T> => 'onClick' in col

// Bind each row-menu entry's handler to this row's primary key.
const rowMenuItems = (col: MenuColumn<T>, item: T): MenuItem[] =>
  col.menu.map((entry) => ({
    title: entry.title,
    icon: entry.icon,
    danger: entry.danger,
    onClick: () => entry.onClick(props.itemKey ? (item as any)[props.itemKey] : item),
  }))

const cellValue = (item: T, col: FieldColumn<T>): any => (item as any)[col.field]

// A badge cell renders one pill per value: an array field (e.g. an enum-chips
// array) becomes a row of pills, a scalar stays a single one. The same
// `colors` record keys both — shareable with a form field's `enumColors`.
const badgeValues = (item: T, col: FieldColumn<T>): any[] => {
  const value = cellValue(item, col)
  return Array.isArray(value) ? value : [value]
}

// An image cell takes the thumbnail an upload field carries (`previewSrc`) over
// the full-size file, and works just as well over a column that is a bare url.
// A gallery holds several, so the cell is a list either way — capped, since a
// row shouldn't grow a filmstrip.
const IMAGE_CELL_LIMIT = 3
const imageSrcs = (item: T, col: FieldColumn<T>): string[] => {
  const value = cellValue(item, col)
  const list = Array.isArray(value) ? value : [value]
  return list.map(previewSrcOf).filter((src): src is string => !!src)
}

const badgeStyle = (value: any, col: FieldColumn<T>) => {
  const color = badgeColor(value, col)
  return {
    color,
    backgroundColor: `color-mix(in srgb, ${color} 15%, transparent)`,
  }
}

const isSortable = (col: TableColumn<T>): boolean => isFieldColumn(col) && !!col.sortable

// Clicking a sortable header cycles asc → desc → unsorted.
const toggleSort = (col: FieldColumn<T>) => {
  const field = String(col.field)
  const current = props.sort
  if (!current || current.field !== field) {
    emit('update:sort', { field, dir: 'asc' })
  } else if (current.dir === 'asc') {
    emit('update:sort', { field, dir: 'desc' })
  } else {
    emit('update:sort', undefined)
  }
}

const sortIcon = (col: TableColumn<T>): string | undefined => {
  if (!isFieldColumn(col) || !col.sortable) return undefined
  if (props.sort?.field !== String(col.field)) return undefined
  return props.sort.dir === 'asc' ? 'arrow-up' : 'arrow-down'
}

const templateCache = new Map<string, (row: Record<string, unknown>) => string>()
const getTemplateRenderer = (template: string) => {
  if (!templateCache.has(template)) {
    templateCache.set(template, compileTemplate(template))
  }
  return templateCache.get(template)!
}

const gridStyle = computed<CSSProperties>(() => {
  const cols = props.columns.map(col =>
    typeof col.width === 'number' ? col.width + 'px' : (col.width ?? '1fr')
  )
  if (props.checkable) cols.unshift('40px')
  return { gridTemplateColumns: cols.join(' ') }
})

const checkedItems = reactive(new Set<any>())

const checkItem = (item: T) => {
  if (checkedItems.has(item)) {
    checkedItems.delete(item)
  } else {
    checkedItems.add(item)
  }
  emitChecked()
}

const selectAllClick = () => {
  if (checkedItems.size > 0) {
    checkedItems.clear()
  } else {
    for (const item of props.data) checkedItems.add(item)
  }
  emitChecked()
}

let cachedChecked: T[] = []
const emitChecked = () => {
  cachedChecked = props.data.filter(item => checkedItems.has(item))
  emit('update:checked', cachedChecked)
}

watch(() => props.checked, () => {
  if (!props.checked || props.checked === cachedChecked) return
  checkedItems.clear()
  for (const item of props.checked) checkedItems.add(item)
}, { immediate: true })
</script>

<script lang="ts">
interface ColumnBase {
  title: string
  width?: number | `${number}fr`
}

export type SortState = { field: string, dir: 'asc' | 'desc' }

// A cell renderer hint. Omitted → the raw value as text.
//   boolean → ✓ / ✗   | date → localized date (`format: "datetime"` adds time)
//   badge   → colored pill (`colors` maps value → color name/hex)
//   image   → thumbnail (an upload field's value, or a bare src)
//   money   → `currency`-formatted number
export type ColumnType = "text" | "boolean" | "date" | "badge" | "image" | "money"

export type FieldColumn<T> = ColumnBase & {
  field: keyof T
  sortable?: boolean
  type?: ColumnType
  format?: "date" | "datetime"
  currency?: string
  colors?: Record<string, string>
  // Text shown for a value, keyed like `colors`; a value without one shows as is.
  labels?: Record<string, string>
  // Shown instead of the value, as in a template column; `field` stays the sort
  // key and decides when the cell is empty.
  template?: string
}

export type TemplateColumn<T> = ColumnBase & {
  template: string
}

export type ActionColumn<T, KeyType = any> = ColumnBase & {
  icon?: string
  text?: string
  onClick: (itemId: KeyType) => Promise<void> | void
}

// A trailing "⋯" cell opening a dropdown with all the row's actions.
export type MenuColumn<T, KeyType = any> = ColumnBase & {
  menu: { title: string, icon?: string, danger?: boolean, onClick: (itemId: KeyType) => void }[]
}

export type TableColumn<T, KeyType = any> = FieldColumn<T> | TemplateColumn<T> | ActionColumn<T, KeyType> | MenuColumn<T, KeyType>
</script>

<style lang="sass">
.v-table
  display: grid

.v-table__header, .v-table__row
  display: grid
  grid-template-columns: subgrid
  grid-column: 1 / -1
  align-items: center

  & > div
    height: 100%
    display: flex
    align-items: center
    padding-left: 16px

.v-table__header
  font-size: 12px
  font-weight: 550
  color: var(--text-secondary-color)
  height: 40px
  box-sizing: border-box
  border-bottom: 1px solid var(--border-color)

  .v-table__sortable
    cursor: pointer
    user-select: none
    gap: 4px

    &:hover
      color: var(--text-color)

  .v-table__sort-icon
    width: 14px
    height: 14px


.v-table__row
  height: 46px
  text-decoration: none
  color: var(--text-color)
  font-weight: 450
  text-align: left
  background: none
  border: none
  font-size: 13.5px
  border-bottom: 1px solid var(--border-color)
  padding: 0
  box-sizing: border-box

  &:last-child
    border-bottom: none

button.v-table__row, a.v-table__row
  cursor: pointer

  &:hover
    background-color: var(--hover-color)

a.v-table__row
  text-decoration: none

.v-table__cell
  min-width: 0

  & > span:not(.v-table__badge, .v-table__text)
    overflow: hidden
    text-overflow: ellipsis
    white-space: nowrap

// A text value wraps to at most two lines and then ends with an ellipsis, so
// it never spills out of its fixed-height row; a long unbroken word (an email,
// a url) breaks instead of running into the next column.
.v-table__text
  display: -webkit-box
  -webkit-box-orient: vertical
  -webkit-line-clamp: 2
  line-clamp: 2
  overflow: hidden
  overflow-wrap: break-word

.v-table__empty
  color: var(--text-secondary-color)

.v-table__bool
  width: 16px
  height: 16px

  &.v-table__bool--true
    color: var(--success-color)

  &.v-table__bool--false
    color: var(--text-secondary-color)

.v-table__badge
  display: inline-flex
  align-items: center
  height: 22px
  padding: 0 10px
  border-radius: 999px
  font-size: 12px
  font-weight: 600
  text-transform: capitalize
  white-space: nowrap

  // Array badge cells render several pills side by side.
  & + .v-table__badge
    margin-left: 4px

.v-table__image
  width: 32px
  height: 32px
  border-radius: 6px
  object-fit: cover
  flex-shrink: 0

  // Spaced only against each other, so a single-image cell is unaffected.
  & + .v-table__image
    margin-left: 6px

// The "+2" after a gallery cell's first few thumbnails.
.v-table__more
  margin-left: 6px
  font-size: 12px
  color: var(--text-secondary-color)

.v-table__row .v-table__actions
  padding: 0
  padding-right: 8px
  justify-content: flex-end
  gap: 8px
  display: flex

// Mobile: keep columns readable and scroll the table sideways inside its card
// instead of crushing every cell to a few characters.
@media (max-width: 800px)
  .v-table
    overflow-x: auto

  .v-table__cell
    min-width: 110px

    // Pills and thumbnails can't wrap like text, so their column grows to fit
    // them instead of running them into the next one.
    &.v-table__cell--fit
      min-width: min-content
</style>
