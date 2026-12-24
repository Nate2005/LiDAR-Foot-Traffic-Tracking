<template>
  <div class="filter-bar" role="group" aria-label="Route filters">
    <button
      type="button"
      class="pill"
      :class="{ active: isActive('walking') }"
      :aria-pressed="isActive('walking')"
      aria-label="Walking"
      title="Walking"
      @click="setMode('walking')"
    >
      <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">
        <circle cx="13" cy="4.2" r="1.9" fill="currentColor" stroke="none" />
        <path
          d="M12.5 8.5 11.5 14M12.5 9.5l3 2.5M12.5 9.5 9.5 12M11.5 14l3 2.5.5 4.5M11.5 14 9.5 21"
        />
      </svg>
    </button>
    <button
      type="button"
      class="pill"
      :class="{ active: isActive('bike') }"
      :aria-pressed="isActive('bike')"
      aria-label="Bike or scooter"
      title="Bike / scooter"
      @click="setMode('bike')"
    >
      <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">
        <circle cx="5.5" cy="16.5" r="3.5" />
        <circle cx="18.5" cy="16.5" r="3.5" />
        <path d="M5.5 16.5 9 9h5.5l4 7.5M9 9 12 16.5M8 7h2.5M14.5 9l-1-2.5h2" />
      </svg>
    </button>
    <button
      type="button"
      class="pill"
      :class="{ active: isActive('ada') }"
      :aria-pressed="isActive('ada')"
      aria-label="Accessible (ADA) routes"
      title="Accessible (ADA) routes"
      @click="toggleAda"
    >
      <svg viewBox="0 0 24 24" class="icon" aria-hidden="true">
        <circle cx="10" cy="4.2" r="1.9" fill="currentColor" stroke="none" />
        <path d="M10 8v6.5h5.5l2.5 5M10 11.5h4.5" />
        <path d="M6.5 11.5a5.2 5.2 0 1 0 7.8 6.4" />
      </svg>
    </button>
    <button
      type="button"
      class="pill toggle-pill"
      :class="{ active: avoidStreets }"
      :aria-pressed="avoidStreets"
      aria-label="Avoid street routes"
      title="Avoid streets"
      @click="toggleAvoidStreets"
    >
      <svg viewBox="0 0 24 24" class="icon toggle-icon" aria-hidden="true">
        <circle cx="12" cy="12" r="8.5" />
        <path d="M6.2 6.2 17.8 17.8" />
      </svg>
      <span>No streets</span>
    </button>
  </div>

  <div class="poi-filter-row" role="group" aria-label="Map point filters">
    <button
      type="button"
      class="poi-pill poi-pill--all"
      :class="{ active: allPoiOn }"
      :aria-pressed="allPoiOn"
      aria-label="Show all map points"
      title="Show all"
      @click="showAllPoi"
    >
      All
    </button>
    <button
      v-for="layer in POI_LAYERS"
      :key="layer.id"
      type="button"
      class="poi-pill"
      :class="{ active: isPoiActive(layer.id) }"
      :style="{ '--poi-color': layer.color }"
      :aria-pressed="isPoiActive(layer.id)"
      :aria-label="layer.label"
      :title="layer.label"
      @click="togglePoi(layer.id)"
    >
      {{ layer.label }}
    </button>
  </div>
</template>

<script setup lang="ts">
import { useRouteFilters } from '../composables/useRouteFilters'
import { usePoiFilters } from '../composables/usePoiFilters'
import { POI_LAYERS } from '../services/map'
import type { TravelMode } from '../types/route'

const mode = defineModel<TravelMode>('mode', { default: 'walking' })
const ada = defineModel<boolean>('ada', { default: false })
const avoidStreets = defineModel<boolean>('avoidStreets', { default: false })

const { isActive, setMode, toggleAda, toggleAvoidStreets } = useRouteFilters(mode, ada, avoidStreets)

// Shared state: MapView's watcher reads the same poiVisible object these
// buttons write to, so no prop or event has to carry the change through
// SearchPanel.vue.
const { isPoiActive, togglePoi, showAllPoi, allPoiOn } = usePoiFilters()
</script>

<style scoped>
.filter-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding-top: 8px;
}

.pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 1px solid var(--unr-silver);
  background: var(--unr-white);
  color: var(--unr-blue);
  border-radius: 999px;
  cursor: pointer;
}

.pill:hover {
  background: var(--unr-silver);
}

.icon {
  width: 24px;
  height: 24px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.pill.active {
  background: var(--unr-blue);
  border-color: var(--unr-blue);
  color: var(--unr-white);
}

.toggle-pill {
  width: 100%;
  height: 34px;
  padding: 0 12px;
  gap: 6px;
  font-family: var(--font-body);
  font-size: 13px;
  font-weight: 500;
  border-style: dashed;
}

.toggle-icon {
  width: 17px;
  height: 17px;
}

.toggle-pill.active {
  border-style: solid;
  background: color-mix(in srgb, var(--unr-blue) 14%, var(--unr-white));
  border-color: var(--unr-blue);
  color: var(--unr-blue);
}

.pill:focus-visible {
  outline: 2px solid var(--unr-blue);
  outline-offset: 2px;
}

.poi-filter-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding-top: 8px;
}

.poi-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 30px;
  padding: 0 10px;
  border: 1.5px solid var(--poi-color, var(--unr-blue));
  background: var(--unr-white);
  color: var(--poi-color, var(--unr-blue));
  border-radius: 999px;
  font-family: var(--font-body);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}

.poi-pill:hover {
  background: color-mix(in srgb, var(--poi-color, var(--unr-blue)) 14%, var(--unr-white));
}

.poi-pill.active {
  background: var(--poi-color, var(--unr-blue));
  border-color: var(--poi-color, var(--unr-blue));
  color: var(--unr-white);
}

.poi-pill--all {
  --poi-color: var(--unr-blue);
}

.poi-pill:focus-visible {
  outline: 2px solid var(--unr-blue);
  outline-offset: 2px;
}
</style>