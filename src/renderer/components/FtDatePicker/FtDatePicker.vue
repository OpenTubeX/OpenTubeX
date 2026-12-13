<template>
  <div
    ref="root"
    class="select outlined ftDatePicker"
    :class="{ open }"
    @focusout="handleFocusOut"
  >
    <!-- Holds the value as a form field, like the hidden native select of FtSelect. -->
    <input
      class="nativeSelect"
      type="date"
      :value="value"
      :min="min"
      :max="max"
      :disabled="disabled"
      aria-hidden="true"
      inert
      tabindex="-1"
      @change="emit('change', $event.target.value)"
    >
    <button
      :id="id"
      ref="trigger"
      type="button"
      class="select-text"
      :class="{ disabled }"
      aria-haspopup="dialog"
      :aria-expanded="open"
      :aria-controls="open ? `${id}-dialog` : null"
      :aria-labelledby="`${id}-label`"
      :aria-describedby="`${id}-value`"
      :aria-invalid="invalid || null"
      :disabled="disabled"
      :style="{ anchorName: rendered && !phoneLayout ? popupAnchor : null }"
      @click="open ? closePicker() : openPicker()"
      @keydown="handleTriggerKeydown"
    >
      <span class="selectValueBox">
        <span
          :id="`${id}-value`"
          class="selectedValue"
          :class="{ emptyValue: !selectedDate }"
        >{{ selectedDate ? fieldFormat.format(selectedDate) : emptyLabel }}</span>
      </span>
    </button>
    <FtIcon
      :icon="['fas', 'angle-down']"
      class="iconSelect"
      aria-hidden="true"
    />
    <fieldset
      class="selectOutline"
      :class="{ invalid }"
      role="presentation"
    >
      <legend class="selectLegend">
        <label
          :id="`${id}-label`"
          class="select-label"
          :for="id"
          :title="label"
        >
          <FtIcon
            v-if="icon !== null"
            :icon="icon"
            class="select-icon"
            aria-hidden="true"
          />
          <span class="select-label-text">
            <span class="select-placeholder">{{ label }}</span>
          </span>
        </label>
      </legend>
    </fieldset>
    <Teleport
      v-if="settingsOverlayActive"
      :to="popupTarget"
    >
      <FtMobileSheet
        v-if="rendered"
        :enabled="phoneLayout"
        :open="open"
        :title="label"
        compact
        @closed="open = false; rendered = false"
        @close="closePicker()"
      >
        <!-- Focus moves to the calendar, and clicks on its padding keep it there. -->
        <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
        <div
          :id="`${id}-dialog`"
          ref="popup"
          v-overlay-scrollbars="phoneLayout"
          class="datePickerPopup"
          :class="phoneLayout ? 'phoneCalendar' : 'selectDropdown'"
          :role="phoneLayout ? null : 'dialog'"
          :aria-label="phoneLayout ? null : label"
          :style="phoneLayout ? null : popupStyle"
          tabindex="-1"
          @keydown.esc.stop.prevent="closePicker(true)"
          @keydown="handlePopupKeydown"
          @focusout="handleFocusOut"
        >
          <div class="calendarHeader">
            <button
              :id="`${id}-title`"
              type="button"
              class="calendarTitle"
              :aria-expanded="view === 'months'"
              :title="t('Date Picker.Choose Month')"
              @click="toggleView"
            >
              <span aria-live="polite">{{ view === 'months' ? yearFormat.format(viewDate) : titleFormat.format(viewDate) }}</span>
              <FtIcon
                :icon="['fas', 'angle-down']"
                class="calendarTitleArrow"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              class="calendarStep"
              :aria-label="view === 'months' ? t('Date Picker.Previous Year') : t('Date Picker.Previous Month')"
              :title="view === 'months' ? t('Date Picker.Previous Year') : t('Date Picker.Previous Month')"
              :disabled="!canStep(-1)"
              @click="step(-1)"
            >
              <FtIcon
                :icon="['fas', 'angle-left']"
                class="calendarStepIcon"
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              class="calendarStep"
              :aria-label="view === 'months' ? t('Date Picker.Next Year') : t('Date Picker.Next Month')"
              :title="view === 'months' ? t('Date Picker.Next Year') : t('Date Picker.Next Month')"
              :disabled="!canStep(1)"
              @click="step(1)"
            >
              <FtIcon
                :icon="['fas', 'angle-right']"
                class="calendarStepIcon"
                aria-hidden="true"
              />
            </button>
          </div>
          <div
            v-if="view === 'months'"
            class="calendarMonths"
            role="group"
            :aria-labelledby="`${id}-title`"
          >
            <button
              v-for="month in months"
              :key="month.index"
              type="button"
              class="calendarMonth"
              :class="{ selected: month.selected, current: month.current }"
              :aria-pressed="month.selected"
              :aria-label="month.label"
              :disabled="month.disabled"
              :data-month="month.index"
              @click="chooseMonth(month.index)"
            >
              {{ month.name }}
            </button>
          </div>
          <!-- The grid's days take focus in its place, one at a time. -->
          <!-- eslint-disable-next-line vuejs-accessibility/interactive-supports-focus -->
          <table
            v-else
            class="calendarGrid"
            role="grid"
            :aria-labelledby="`${id}-title`"
            @keydown="handleGridKeydown"
          >
            <thead>
              <tr>
                <th
                  v-for="weekday in weekdays"
                  :key="weekday.long"
                  scope="col"
                  :abbr="weekday.long"
                >
                  <span aria-hidden="true">{{ weekday.narrow }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="(week, weekIndex) in weeks"
                :key="weekIndex"
              >
                <td
                  v-for="day in week"
                  :key="day.key"
                  :aria-selected="day.selected"
                >
                  <button
                    type="button"
                    class="calendarDay"
                    :class="{ outside: day.outside, selected: day.selected, today: day.today }"
                    :data-date="day.key"
                    :tabindex="day.key === focusedKey ? 0 : -1"
                    :aria-label="day.label"
                    :aria-current="day.today ? 'date' : null"
                    :aria-disabled="day.disabled || null"
                    @click="chooseDay(day)"
                  >
                    {{ day.number }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
          <div class="calendarActions">
            <FtButton
              variant="text"
              :label="t('Date Picker.Clear')"
              :icon="['fas', 'xmark']"
              :disabled="!value"
              @click="select('')"
            />
            <FtButton
              variant="text"
              :label="t('Date Picker.Today')"
              :icon="['fas', 'calendar-day']"
              :disabled="isOutOfRange(todayKey)"
              @click="select(todayKey)"
            />
          </div>
        </div>
      </FtMobileSheet>
    </Teleport>
  </div>
</template>

<script setup>
import { FtIcon } from '@opentubex/icons'
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import FtButton from '../FtButton/FtButton.vue'
import FtMobileSheet from '../FtMobileSheet/FtMobileSheet.vue'
import { PHONE_LAYOUT_QUERY, usePhoneLayout } from '../../composables/usePhoneLayout'
import { useAnchoredViewportBounds } from '../../composables/useAnchoredViewportBounds'
import { useSettingsOverlay } from '../../composables/useSettingsOverlay'
import { getAnchoredPosition, getTopChromeBottom, supportsAnchorPositioning } from '../../helpers/anchoredPosition'
import { getFullscreenLayer } from '../../helpers/fullscreenLayer'
import { listenForOutsidePress } from '../../helpers/outsidePress'
import { addDays, startOfWeek, toDateKey } from '../../helpers/watchStatsPeriods'
import { firstDayOfWeek, makeDate, parseDateKey } from './calendar'

const props = defineProps({
  label: { type: String, required: true },
  icon: { type: Array, default: null },
  // A local calendar day as `YYYY-MM-DD`, or '' for none
  value: { type: String, default: '' },
  // The earliest and latest days that can be chosen, as `YYYY-MM-DD`
  min: { type: String, default: null },
  max: { type: String, default: null },
  // Shown while no day is chosen
  emptyLabel: { type: String, default: '' },
  invalid: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false }
})

const emit = defineEmits(['change'])

const { t, locale } = useI18n()
const id = useId()
const popupAnchor = `--date-picker-${id}`
const root = useTemplateRef('root')
const trigger = useTemplateRef('trigger')
const popup = useTemplateRef('popup')

const phoneLayout = usePhoneLayout(process.env.IS_CAPACITOR
  ? `(any-pointer: coarse), ${PHONE_LAYOUT_QUERY}`
  : PHONE_LAYOUT_QUERY)
const open = ref(false)
// Phone sheets stay rendered until their closing animation ends.
const rendered = ref(false)
const view = ref('days')
// The first day of the month or year on screen
const viewDate = shallowRef(new Date())
const focusedKey = ref('')
const todayKey = ref(toDateKey(new Date()))
const popupStyle = ref({})
const popupTarget = shallowRef(getFullscreenLayer() ?? document.body)

const settingsOverlayActive = useSettingsOverlay(() => {
  open.value = false
  rendered.value = false
})
useAnchoredViewportBounds(trigger, popup, computed(() => open.value && !phoneLayout.value))

const selectedDate = computed(() => parseDateKey(props.value))
const weekStart = computed(() => firstDayOfWeek(locale.value))
/**
 * The grid follows Gregorian months, so names and numbers must too, also in
 * locales whose default calendar differs, such as Persian.
 * @param {Intl.DateTimeFormatOptions} options
 */
function dateFormat(options) {
  return new Intl.DateTimeFormat(locale.value, { ...options, calendar: 'gregory' })
}
const fieldFormat = computed(() => dateFormat({ dateStyle: 'medium' }))
const titleFormat = computed(() => dateFormat({ month: 'long', year: 'numeric' }))
const yearFormat = computed(() => dateFormat({ year: 'numeric' }))

const weekdays = computed(() => {
  const narrow = dateFormat({ weekday: 'narrow' })
  const long = dateFormat({ weekday: 'long' })
  const first = startOfWeek(new Date(2024, 0, 10), weekStart.value)
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(first, index)
    return { narrow: narrow.format(date), long: long.format(date) }
  })
})

/** Six weeks, so the grid keeps its height from month to month. */
const weeks = computed(() => {
  const labelFormat = dateFormat({ dateStyle: 'full' })
  const numberFormat = dateFormat({ day: 'numeric' })
  const month = viewDate.value.getMonth()
  const first = startOfWeek(viewDate.value, weekStart.value)
  return Array.from({ length: 6 }, (_, week) => Array.from({ length: 7 }, (_, weekday) => {
    const date = addDays(first, week * 7 + weekday)
    const key = toDateKey(date)
    return {
      key,
      date,
      number: numberFormat.format(date),
      label: labelFormat.format(date),
      outside: date.getMonth() !== month,
      selected: key === props.value,
      today: key === todayKey.value,
      disabled: isOutOfRange(key)
    }
  }))
})

const months = computed(() => {
  const nameFormat = dateFormat({ month: 'short' })
  const labelFormat = dateFormat({ month: 'long', year: 'numeric' })
  const year = viewDate.value.getFullYear()
  const today = parseDateKey(todayKey.value)
  return Array.from({ length: 12 }, (_, index) => {
    const date = makeDate(year, index, 1)
    return {
      index,
      name: nameFormat.format(date),
      label: labelFormat.format(date),
      selected: selectedDate.value?.getFullYear() === year && selectedDate.value.getMonth() === index,
      current: today.getFullYear() === year && today.getMonth() === index,
      disabled: isMonthOutOfRange(year, index)
    }
  })
})

// Keys compare in calendar order as strings.
const minKey = computed(() => props.min || null)
const maxKey = computed(() => props.max || null)

/** @param {string} key */
function isOutOfRange(key) {
  // Keys of years past 9999 or before 1 have more digits or a sign.
  return !/^\d{4}-/.test(key) || key < '0001' ||
    (minKey.value !== null && key < minKey.value) || (maxKey.value !== null && key > maxKey.value)
}

/** @param {number} year @param {number} month */
function isMonthOutOfRange(year, month) {
  return (maxKey.value !== null && toDateKey(makeDate(year, month, 1)) > maxKey.value) ||
    (minKey.value !== null && toDateKey(makeDate(year, month + 1, 0)) < minKey.value)
}

// Date keys have four-digit years.
const MIN_YEAR = 1
const MAX_YEAR = 9999

/** @param {number} direction */
function canStep(direction) {
  const year = viewDate.value.getFullYear()
  if (view.value === 'months') {
    const nextYear = year + direction
    return nextYear >= MIN_YEAR && nextYear <= MAX_YEAR &&
      Array.from({ length: 12 }, (_, month) => month).some(month => !isMonthOutOfRange(nextYear, month))
  }
  const next = makeDate(year, viewDate.value.getMonth() + direction, 1)
  return next.getFullYear() >= MIN_YEAR && next.getFullYear() <= MAX_YEAR &&
    !isMonthOutOfRange(year, viewDate.value.getMonth() + direction)
}

/** @param {number} direction */
function step(direction) {
  const date = viewDate.value
  viewDate.value = view.value === 'months'
    ? makeDate(date.getFullYear() + direction, 0, 1)
    : makeDate(date.getFullYear(), date.getMonth() + direction, 1)
  if (view.value === 'days') focusedKey.value = clampKey(toDateKey(clampDate(moveInMonth(parseDateKey(focusedKey.value), viewDate.value))))
}

/**
 * The same day of another month, or that month's last day when it is shorter.
 * @param {Date} date
 * @param {Date} month
 */
function moveInMonth(date, month) {
  const lastDay = makeDate(month.getFullYear(), month.getMonth() + 1, 0).getDate()
  return makeDate(month.getFullYear(), month.getMonth(), Math.min(date.getDate(), lastDay))
}

/**
 * Keeps a date within the years that date keys can hold.
 * @param {Date} date
 */
function clampDate(date) {
  if (date.getFullYear() < MIN_YEAR) return makeDate(MIN_YEAR, 0, 1)
  if (date.getFullYear() > MAX_YEAR) return makeDate(MAX_YEAR, 11, 31)
  return date
}

/** @param {string} key */
function clampKey(key) {
  const first = minKey.value ?? `${String(MIN_YEAR).padStart(4, '0')}-01-01`
  const last = maxKey.value ?? `${MAX_YEAR}-12-31`
  if (key < first) return first
  if (key > last) return last
  return key
}

function toggleView() {
  const month = parseDateKey(focusedKey.value).getMonth()
  if (view.value === 'months') {
    chooseMonth(month)
    return
  }
  view.value = 'months'
  viewDate.value = makeDate(viewDate.value.getFullYear(), 0, 1)
  focusMonth(month)
}

/** @param {number} month */
function chooseMonth(month) {
  view.value = 'days'
  const date = makeDate(viewDate.value.getFullYear(), month, 1)
  showMonth(moveInMonth(parseDateKey(focusedKey.value), date), true)
}

/** @param {number} month */
async function focusMonth(month) {
  await nextTick()
  const buttons = [...(popup.value?.querySelectorAll('.calendarMonth') ?? [])]
  const target = buttons.find(button => Number(button.dataset.month) === month && !button.disabled) ??
    buttons.find(button => !button.disabled)
  target?.focus()
}

/**
 * Shows the month of `date` and gives that day the grid's focus.
 * @param {Date} date
 * @param {boolean} [moveFocus]
 */
async function showMonth(date, moveFocus = false) {
  const key = clampKey(toDateKey(clampDate(date)))
  const shown = parseDateKey(key)
  focusedKey.value = key
  if (shown.getFullYear() !== viewDate.value.getFullYear() || shown.getMonth() !== viewDate.value.getMonth()) {
    viewDate.value = makeDate(shown.getFullYear(), shown.getMonth(), 1)
  }
  if (!moveFocus) return
  await nextTick()
  popup.value?.querySelector(`.calendarDay[data-date="${key}"]`)?.focus()
}

function openPicker() {
  if (props.disabled || !settingsOverlayActive.value) return
  todayKey.value = toDateKey(new Date())
  view.value = 'days'
  viewDate.value = new Date(0)
  popupTarget.value = (phoneLayout.value ? root.value?.closest('.profileDropdown') : null) ??
    root.value?.closest('.prompt, .tutorialCard, .tabOrganizerBackdrop') ?? getFullscreenLayer() ?? document.body
  open.value = true
  rendered.value = true
  nextTick(async () => {
    if (!open.value) return
    updatePosition()
    await showMonth(selectedDate.value ?? parseDateKey(todayKey.value), true)
  })
}

/** @param {boolean} [restoreFocus] */
function closePicker(restoreFocus = false) {
  if (!open.value) return
  open.value = false
  if (!phoneLayout.value) rendered.value = false
  if (restoreFocus && settingsOverlayActive.value) trigger.value?.focus()
}

/** @param {string} key */
function select(key) {
  if (key !== '' && isOutOfRange(key)) return
  if (key !== props.value) emit('change', key)
  closePicker(true)
}

/** @param {{ key: string, date: Date, disabled: boolean }} day */
function chooseDay(day) {
  // A disabled day only takes the focus, or the closest day that can.
  if (day.disabled) {
    showMonth(day.date, true)
    return
  }
  select(day.key)
}

/** @param {KeyboardEvent} event */
function handleTriggerKeydown(event) {
  // Alt+Down opens date fields, as it does selects.
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.altKey && !open.value) {
    event.preventDefault()
    openPicker()
  }
}

/** @param {KeyboardEvent} event */
function handleGridKeydown(event) {
  const date = parseDateKey(focusedKey.value)
  if (date === null || event.ctrlKey || event.metaKey || event.altKey) return
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl'
  const days = {
    ArrowLeft: rtl ? 1 : -1,
    ArrowRight: rtl ? -1 : 1,
    ArrowUp: -7,
    ArrowDown: 7
  }
  let next = null
  if (event.key in days) {
    next = addDays(date, days[event.key])
  } else if (event.key === 'Home' || event.key === 'End') {
    const first = startOfWeek(date, weekStart.value)
    next = event.key === 'Home' ? first : addDays(first, 6)
  } else if (event.key === 'PageUp' || event.key === 'PageDown') {
    const offset = (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1)
    next = moveInMonth(date, makeDate(date.getFullYear(), date.getMonth() + offset, 1))
  }
  if (next === null) return
  event.preventDefault()
  showMonth(next, true)
}

let stopOutsidePress = null
function removeOpenListeners() {
  stopOutsidePress?.()
  stopOutsidePress = null
  window.removeEventListener('resize', updatePosition)
  window.removeEventListener('scroll', handleScroll, true)
}
watch(open, shown => {
  removeOpenListeners()
  if (!shown) return
  stopOutsidePress = listenForOutsidePress(handleOutsidePress, true)
  window.addEventListener('resize', updatePosition)
  // Without CSS anchors the popup keeps fixed coordinates, so it follows the field itself.
  if (!supportsAnchorPositioning) window.addEventListener('scroll', handleScroll, true)
})
onBeforeUnmount(removeOpenListeners)

/** @param {Event} event */
function handleScroll(event) {
  if (event.target instanceof Node && event.target.contains(trigger.value)) updatePosition()
}

watch(() => props.disabled, disabled => {
  if (disabled) closePicker()
})

/** @param {PointerEvent} event */
function handleOutsidePress(event) {
  if (phoneLayout.value) return
  const target = event.target
  if (target instanceof Node && (root.value?.contains(target) || popup.value?.contains(target))) return
  closePicker()
}

/** @param {FocusEvent} event */
function handleFocusOut(event) {
  if (phoneLayout.value || !open.value) return
  const next = event.relatedTarget
  // Presses outside close the calendar on their own. Without a new target,
  // focus left with a day that the next month replaced, or left the window.
  if (next === null || root.value?.contains(next) || popup.value?.contains(next)) return
  closePicker()
}

/**
 * Keeps Tab inside the calendar, like other dialogs. Escape closes it.
 * @param {KeyboardEvent} event
 */
function handlePopupKeydown(event) {
  if (event.key !== 'Tab' || phoneLayout.value) return
  const focusable = [...popup.value.querySelectorAll('button:not(:disabled)')]
    .filter(button => button.tabIndex >= 0)
  const first = focusable[0]
  const last = focusable.at(-1)
  if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
    event.preventDefault()
    ;(event.shiftKey ? last : first)?.focus()
  }
}

function updatePosition() {
  if (phoneLayout.value || !open.value) return
  const button = trigger.value
  const element = popup.value
  if (!button || !element) return

  const margin = 8
  const gap = 4
  const rect = button.getBoundingClientRect()
  const width = element.offsetWidth
  const height = element.offsetHeight
  const minTop = Math.max(margin, getTopChromeBottom() + gap)
  const maxBottom = window.innerHeight - margin
  const openAbove = rect.bottom + gap + height > maxBottom && rect.top - gap - height >= minTop
  const rtl = getComputedStyle(button).direction === 'rtl'
  const left = rtl ? rect.right - width : rect.left
  const top = openAbove ? rect.top - gap - height : rect.bottom + gap
  popupStyle.value = getAnchoredPosition(popupAnchor, rect, left, top, {
    minLeft: margin,
    maxLeft: Math.max(margin, window.innerWidth - margin - width),
    minTop,
    maxTop: Math.max(minTop, maxBottom - height)
  })
}
</script>

<style scoped src="../FtSelect/FtSelect.css" />
<style scoped src="./FtDatePicker.css" />
