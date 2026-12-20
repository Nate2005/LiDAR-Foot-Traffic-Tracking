<template>
  <!-- Floating search panel: From and To boxes, a dropdown, and the travel filters. -->
  <div class="search-overlay">
    <label class="field">
      <span class="label">From</span>
      <input
        class="search-input"
        v-model="fromText"
        placeholder="Search buildings..."
        aria-label="From"
        autocomplete="off"
        @focus="onFocus('from')"
        @input="onInput('from')"
        @blur="onBlur"
      />
    </label>

    <label class="field">
      <span class="label">To</span>
      <input
        class="search-input"
        v-model="toText"
        placeholder="Search buildings..."
        aria-label="To"
        autocomplete="off"
        @focus="onFocus('to')"
        @input="onInput('to')"
        @blur="onBlur"
      />
    </label>

    <!-- Shown while a box has focus. @mousedown.prevent keeps the input focused so blur doesn't fire first. -->
    <ul v-if="activeField && suggestions.length" class="dropdown" role="listbox">
      <li
        v-for="option in suggestions"
        :key="option.id"
        role="option"
        class="item"
        @mousedown.prevent="chooseOption(option)"
      >
        {{ option.name }}
      </li>
    </ul>

    <RouteFilterBar
      v-model:mode="mode"
      v-model:ada="ada"
      v-model:avoidStreets="avoidStreets"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * Search panel. Its logic lives in useRouteSearch; this file only wires the
 * composable to the template and re-emits its results to the parent page.
 */
import { onMounted } from 'vue'
import RouteFilterBar from './RouteFilterBar.vue'
import { useRouteSearch, type RouteOptions } from '../composables/useRouteSearch'
import type { RouteRequest } from '../types/route'

/** `route` fires when a full request is ready. `options` fires when mode, ADA, or avoidStreets changes. */
const emit = defineEmits<{
  route: [request: RouteRequest]
  options: [options: RouteOptions]
}>()

const {
  fromText,
  toText,
  activeField,
  mode,
  ada,
  avoidStreets,
  suggestions,
  onFocus,
  onBlur,
  onInput,
  chooseOption,
  selectBuilding,
  submitRoute,
  prefillCurrentLocation,
  init,
} = useRouteSearch(
  (request) => emit('route', request),
  (options) => emit('options', options),
)

// Set up the From default and recent searches once the panel is mounted.
onMounted(init)

// Expose these so a parent can drive the panel directly if needed.
defineExpose({ prefillCurrentLocation, selectBuilding, submitRoute })
</script>

<style scoped>
.search-overlay {
  position: absolute;
  top: 10px;
  left: 12px;
  z-index: 1000;

  width: 25%;
  min-width: 260px;
  max-width: calc(100vw - 24px);

  background: var(--unr-white);
  border-radius: 8px;
  box-shadow: 0 2px 12px rgba(15, 24, 34, 0.2);

  padding: 8px;
  font-family: var(--font-body);
  color: var(--unr-black);
}

.field {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.label {
  width: 36px;
  font-family: var(--font-body);
  font-size: 13px;
  color: var(--unr-blue);
}

.search-input {
  flex: 1;
  height: 40px;
  box-sizing: border-box;
  font-family: var(--font-body);
  font-size: 16px;
  color: var(--unr-black);
  background: var(--unr-white);
  padding: 0 12px;
  border-radius: 6px;
  border: 1px solid var(--unr-silver);
}

.search-input::placeholder {
  color: var(--unr-blue);
  opacity: 0.6;
}

.search-input:focus-visible {
  outline: 2px solid var(--unr-blue);
  outline-offset: 1px;
}

.dropdown {
  list-style: none;
  margin: 0 0 4px;
  padding: 4px 0;
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--unr-silver);
  border-radius: 6px;
  background: var(--unr-white);
}

.item {
  font-family: var(--font-body);
  padding: 10px 12px;
  cursor: pointer;
  font-size: 15px;
  color: var(--unr-black);
}

.item:hover {
  background: var(--unr-silver);
}
</style>