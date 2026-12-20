/**
 * Shared campus data for the search box and the map.
 *
 * Starts with the static building list (so the search works immediately and
 * when the API is down). load() fetches from either the API or static files
 * based on `useApi`; when it succeeds, the building list and building -> node
 * lookup are replaced.
 */
import { computed, ref } from 'vue'
import { buildings as staticBuildings } from '../data/buildings'
import {
  fetchCampusData,
  type CampusGraphData,
  type LoadCampusDataOptions,
} from '../services/campusApi'

const data = ref<CampusGraphData | null>(null)
const loadError = ref<string | null>(null)
let pending: Promise<CampusGraphData | null> | null = null
let activeSource: boolean | null = null

/** Buildings to search: from the API/data when loaded, otherwise the static list. */
const buildings = computed(() => data.value?.buildings ?? staticBuildings)

/**
 * Loads campus data once per source mode (`useApi`). Never rejects: on failure
 * it records the error, keeps the static list, and resolves to null.
 */
function load(options: LoadCampusDataOptions = {}): Promise<CampusGraphData | null> {
  const useApi = options.useApi ?? import.meta.env?.VITE_USE_API !== 'false'

  if (activeSource !== useApi) {
    pending = null
    activeSource = useApi
  }

  if (!pending) {
    pending = fetchCampusData({ ...options, useApi })
      .then((result) => {
        data.value = result
        loadError.value = null
        return result
      })
      .catch((err: unknown) => {
        loadError.value = err instanceof Error ? err.message : String(err)
        pending = null
        activeSource = null
        return null
      })
  }
  return pending
}

/** The graph node for a building id, or null if unknown (or data not loaded). */
function nodeForBuilding(buildingId: string): string | null {
  return data.value?.nodeForBuilding[buildingId] ?? null
}

/** Clears everything. For tests. */
function reset() {
  data.value = null
  loadError.value = null
  pending = null
  activeSource = null
}

export function useCampusData() {
  return { data, buildings, loadError, load, nodeForBuilding, reset }
}