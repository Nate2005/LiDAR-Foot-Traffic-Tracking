/**
 * State and logic for the From / To search boxes.
 *
 * Handles suggestions, recent searches, the "Current location" default, and
 * building the route request. Contains no DOM or component code, so it can be
 * tested on its own.
 */
import { computed, ref, watch } from 'vue'
import { useCampusData } from './useCampusData'
import type { Building, RouteRequest, TravelMode } from '../types/route'

/** localStorage key for recent destinations. */
export const STORAGE_KEY = 'recentSearches'
/** How many recent destinations to keep. */
export const MAX_RECENT = 5
export const CURRENT_LOCATION = 'Current location'
/** Special entry shown in the From list. Its fromId is null, meaning "use my location". */
export const CURRENT_LOCATION_OPTION: Building = { id: '__current__', name: CURRENT_LOCATION }

/** True when the lowercase query is in the building's name, code or other name. */
function matches(b: Building, query: string): boolean {
  return (
    b.name.toLowerCase().includes(query) ||
    (b.code?.toLowerCase().includes(query) ?? false) ||
    (b.altName?.toLowerCase().includes(query) ?? false)
  )
}

export type SearchField = 'from' | 'to'
export type RouteOptions = { mode: TravelMode; ada: boolean; avoidStreets: boolean }

/**
 * @param onRoute called when a full request (start and destination) is ready
 * @param onOptions called when the mode, ADA, or avoidStreets setting changes, even before a destination is chosen
 */
export function useRouteSearch(
  onRoute: (request: RouteRequest) => void,
  onOptions?: (options: RouteOptions) => void,
) {
  // Buildings come from the API once loaded, otherwise from the static list.
  const { buildings } = useCampusData()
  const fromText = ref('')
  const toText = ref('')
  /** The chosen start building. null means current location. */
  const selectedFrom = ref<Building | null>(null)
  /** The chosen destination. */
  const selected = ref<Building | null>(null)
  /** Which box has focus, or null. Controls whether the dropdown shows. */
  const activeField = ref<SearchField | null>(null)
  const mode = ref<TravelMode>('walking')
  const ada = ref(false)
  const avoidStreets = ref(false)
  const recentSearches = ref<Building[]>([])

  /**
   * Dropdown contents. For "From", shows all buildings with Current location
   * on top. For "To", filters by the typed text, or shows recent searches when empty.
   */
  const suggestions = computed<Building[]>(() => {
    if (activeField.value === 'from') {
      const query = fromText.value.trim().toLowerCase()
      // Show everything when the box is untouched or still says "Current location".
      if (!query || fromText.value === CURRENT_LOCATION) {
        return [CURRENT_LOCATION_OPTION, ...buildings.value]
      }
      return buildings.value.filter((b) => matches(b, query))
    }
    const query = toText.value.trim().toLowerCase()
    if (!query) return recentSearches.value
    return buildings.value.filter((b) => matches(b, query))
  })

  /** Resets the From box to "Current location". */
  function prefillCurrentLocation() {
    selectedFrom.value = null
    fromText.value = CURRENT_LOCATION
  }

  /** Loads recent destinations from localStorage. Ignores bad or missing data. */
  function loadRecentSearches() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY)
      const ids: string[] = raw ? JSON.parse(raw) : []
      recentSearches.value = ids
        .map((id) => buildings.value.find((b) => b.id === id))
        .filter((b): b is Building => Boolean(b))
        .slice(0, MAX_RECENT)
    } catch {
      recentSearches.value = []
    }
  }

  /** Moves a building to the front of the recent list and saves it. */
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

  /**
   * On blur, closes the dropdown. If the From box doesn't match a chosen building,
   * it resets to Current location so the text and the actual start stay in sync.
   */
  function onBlur() {
    activeField.value = null
    if (!selectedFrom.value && fromText.value !== CURRENT_LOCATION) {
      prefillCurrentLocation()
    }
  }

  /** Typing in a box clears that box's selection until the user picks an option again. */
  function onInput(field: SearchField) {
    activeField.value = field
    if (field === 'from') selectedFrom.value = null
    else selected.value = null
  }

  /** Chooses a destination, saves it to recents, and requests a route. */
  function selectBuilding(building: Building) {
    selected.value = building
    toText.value = building.name
    activeField.value = null
    saveRecentSearch(building)
    submitRoute()
  }

  /**
   * Handles a dropdown click. In the From box, sets the start and requests a route.
   * In the To box, selects the destination.
   */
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

  /** Sends a route request, but only once a destination has been chosen. */
  function submitRoute() {
    if (!selected.value) return
    onRoute({
      fromId: selectedFrom.value?.id ?? null,
      toId: selected.value.id,
      mode: mode.value,
      ada: ada.value,
      avoidStreets: avoidStreets.value,
    })
  }

  // When a filter changes, tell the map right away. Then request a route if a
  // destination is already chosen. Filter changes never clear the destination.
  watch([mode, ada, avoidStreets], () => {
    onOptions?.({ mode: mode.value, ada: ada.value, avoidStreets: avoidStreets.value })
    submitRoute()
  })

  // The building list can be replaced when the API data arrives, so re-resolve recents.
  watch(buildings, loadRecentSearches)

  /** Runs on mount: sets the From default and loads recent searches. */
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
    avoidStreets,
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