import { computed, ref, watch } from 'vue'
import { buildings } from '../data/buildings'
import type { Building, RouteRequest, TravelMode } from '../types/route'

export const STORAGE_KEY = 'recentSearches'
export const MAX_RECENT = 5
export const CURRENT_LOCATION = 'Current location'
// Special entry shown in the From list; fromId null means "use my location".
export const CURRENT_LOCATION_OPTION: Building = { id: '__current__', name: CURRENT_LOCATION }

export type SearchField = 'from' | 'to'

/**
 * Logic for the From / To search boxes: suggestions, recent searches,
 * current-location default, and building the route request.
 * No Vue components or DOM in here, so it can be unit tested directly.
 */
export function useRouteSearch(onRoute: (request: RouteRequest) => void) {
  const fromText = ref('')
  const toText = ref('')
  const selectedFrom = ref<Building | null>(null) // null = current location
  const selected = ref<Building | null>(null) // destination
  const activeField = ref<SearchField | null>(null)
  const mode = ref<TravelMode>('walking')
  const ada = ref(false)
  const recentSearches = ref<Building[]>([])

  const suggestions = computed<Building[]>(() => {
    if (activeField.value === 'from') {
      const query = fromText.value.trim().toLowerCase()
      // Show everything when the box is empty, still says "Current location",
      // or already holds a chosen building (so it can be changed again).
      if (!query || fromText.value === CURRENT_LOCATION || fromText.value === selectedFrom.value?.name) {
        return [CURRENT_LOCATION_OPTION, ...buildings]
      }
      return buildings.filter((b) => b.name.toLowerCase().includes(query))
    }
    const query = toText.value.trim().toLowerCase()
    // Empty box: recents if there are any, otherwise every building.
    if (!query) return recentSearches.value.length ? recentSearches.value : buildings
    // Already holds a chosen destination: list everything so it can be changed.
    if (toText.value === selected.value?.name) return buildings
    return buildings.filter((b) => b.name.toLowerCase().includes(query))
  })

  function prefillCurrentLocation() {
    selectedFrom.value = null
    fromText.value = CURRENT_LOCATION
  }

  function loadRecentSearches() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      const ids: string[] = raw ? JSON.parse(raw) : []
      recentSearches.value = ids
        .map((id) => buildings.find((b) => b.id === id))
        .filter((b): b is Building => Boolean(b))
        .slice(0, MAX_RECENT)
    } catch {
      recentSearches.value = []
    }
  }

  function saveRecentSearch(building: Building) {
    const next = [building, ...recentSearches.value.filter((b) => b.id !== building.id)].slice(
      0,
      MAX_RECENT,
    )
    recentSearches.value = next
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.map((b) => b.id)))
    } catch {
      // storage unavailable: recents just won't persist
    }
  }

  function onFocus(field: SearchField) {
    activeField.value = field
  }

  function onBlur() {
    activeField.value = null
    // Empty "From" goes back to the default instead of staying blank.
    if (!fromText.value.trim()) prefillCurrentLocation()
  }

  function onInput(field: SearchField) {
    activeField.value = field
    if (field === 'from') selectedFrom.value = null
    else selected.value = null
  }

  function selectBuilding(building: Building) {
    selected.value = building
    toText.value = building.name
    activeField.value = null
    saveRecentSearch(building)
    submitRoute()
  }

  function chooseOption(option: Building) {
    if (activeField.value === 'from') {
      if (option.id === CURRENT_LOCATION_OPTION.id) {
        prefillCurrentLocation()
      } else {
        selectedFrom.value = option
        fromText.value = option.name
      }
      activeField.value = null
      submitRoute()
      return
    }
    selectBuilding(option)
  }

  function submitRoute() {
    if (!selected.value) return
    onRoute({
      fromId: selectedFrom.value?.id ?? null,
      toId: selected.value.id,
      mode: mode.value,
      ada: ada.value,
    })
  }

  // Re-route when a filter changes after a destination was chosen.
  watch([mode, ada], submitRoute)

  function init() {
    prefillCurrentLocation()
    loadRecentSearches()
  }

  return {
    fromText,
    toText,
    selectedFrom,
    selected,
    activeField,
    mode,
    ada,
    recentSearches,
    suggestions,
    prefillCurrentLocation,
    loadRecentSearches,
    saveRecentSearch,
    onFocus,
    onBlur,
    onInput,
    selectBuilding,
    chooseOption,
    submitRoute,
    init,
  }
}
