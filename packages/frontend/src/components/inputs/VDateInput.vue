<template>
  <VFormControl class="v-input-text v-date-input" :label-id="labelId" :label="props.label" :error="error" outline>
    <input
      :id="labelId"
      ref="inputRef"
      :type="props.datetime ? 'datetime-local' : 'date'"
      :name="name"
      :value="displayValue"
      @input="onInput"
    />
    <VInputClear v-if="nullable && model != null && model !== ''" @clear="model = null" />
  </VFormControl>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, useId } from 'vue';
import VFormControl, { type VFormControlProps } from '../VFormControl.vue';
import VInputClear from './VInputClear.vue';
import { display } from '../../utils/display';
import { fromWallTime, toWallTime } from '../../utils/zonedTime';

const props = defineProps<{
  id?: string,
  label?: string,
  error?: VFormControlProps['error'],
  autofocus?: boolean,
  name?: string,
  datetime?: boolean,
  nullable?: boolean
}>()

// A date field's value is the day as typed ("YYYY-MM-DD"). A datetime field's
// is an instant: the typed wall time with the panel zone's offset appended
// ("…T18:00+03:00"), so the server reads the moment that was meant whatever its
// own zone. A cleared field is null when the schema allows it, otherwise
// undefined so the key is dropped from the JSON body.
const model = defineModel<string | number | null | undefined>()

const labelId = props.id ?? useId()

// A string that names its zone ("…Z", "…+03:00") is an instant; one that
// doesn't is wall time already.
const NAMES_ZONE = /(Z|[+-]\d{2}:\d{2})$/i

// Stored values may be ISO strings or an epoch-millis number (however the
// page's `item()` serialized its Date); the native input only accepts its exact
// format. A date is a calendar day — no zone applies; an instant is shown as
// the panel zone's wall time.
const displayValue = computed(() => {
  const v = model.value
  if (v == null || v === '') return ''
  if (!props.datetime) {
    const iso = typeof v === 'number' ? new Date(v).toISOString() : v
    return iso.slice(0, 10)
  }
  if (typeof v === 'string' && !NAMES_ZONE.test(v)) return v.slice(0, 16)
  const ms = typeof v === 'number' ? v : Date.parse(v)
  return isNaN(ms) ? '' : toWallTime(ms, display.tz)
})

const onInput = (e: Event) => {
  const raw = (e.target as HTMLInputElement).value
  if (raw === "") {
    model.value = props.nullable ? null : undefined
    return
  }
  model.value = props.datetime ? (fromWallTime(raw, display.tz) ?? raw) : raw
}

const inputRef = ref<HTMLInputElement>()
onMounted(() => {
  if (props.autofocus || props.error) {
    inputRef.value?.focus()
  }
})
</script>

<style lang="sass">
.v-date-input
  input::-webkit-calendar-picker-indicator
    cursor: pointer
    opacity: 0.6
</style>
