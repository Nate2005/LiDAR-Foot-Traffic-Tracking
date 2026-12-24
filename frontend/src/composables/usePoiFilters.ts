/**
 * Shared on/off state for the POI filter buttons (restrooms, AEDs, ...).
 *
 * The reactive object below is created once, at module load, outside the
 * composable function. Every component that calls usePoiFilters() gets a
 * reference to that same object, so RouteFilterBar's buttons and MapView's
 * watcher are always looking at the same state — no prop or event needs to
 * carry it through SearchPanel.vue.
 */
import { computed, reactive } from 'vue'
import { POI_LAYERS } from '../services/map'

/** One on/off flag per POI_LAYERS[].id, seeded from each layer's own starting visibility. */
const poiVisible = reactive<Record<string, boolean>>(
  Object.fromEntries(POI_LAYERS.map((layer) => [layer.id, layer.visible])),
)

/** Whether one POI category is currently on. Defaults to visible if the id is somehow missing. */
function isPoiActive(layerId: string): boolean {
  return poiVisible[layerId] ?? true
}

/** Toggles one POI category, leaving the others as they are. */
function togglePoi(layerId: string) {
  poiVisible[layerId] = !isPoiActive(layerId)
}

/** Turns every POI category on (the "show all points" shortcut). */
function showAllPoi() {
  for (const layer of POI_LAYERS) poiVisible[layer.id] = true
}

/** True only when every category is currently on. */
const allPoiOn = computed(() => POI_LAYERS.every((layer) => isPoiActive(layer.id)))

export function usePoiFilters() {
  return { poiVisible, isPoiActive, togglePoi, showAllPoi, allPoiOn }
}
