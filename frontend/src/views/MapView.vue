<script setup lang="ts">
/**

- From api THEN Loading from the file 


- Map page. Creates the campus map on mount, forwards search results to it,
- and removes it on unmount.
 */
import { onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import rawStyle from '../styles/style-unr'

import { createMap, type CampusMap } from '../services/map'
import { useCampusData } from '../composables/useCampusData'
import { usePoiFilters } from '../composables/usePoiFilters'
import { closestNode, fetchPoiData } from '../services/campusApi'
import type { RouteRequest, TravelMode } from '../types/route'

import SearchPanel from '../components/SearchPanel.vue'

/** The container element for the map. */
const mapEl = ref<HTMLDivElement | null>(null)
/**
- The map controller from createMap(). shallowRef stops Vue from making the
- MapLibre object reactive, which can break it.
 */
const campus = shallowRef<CampusMap | null>(null)

const campusData = useCampusData()

// Same poiVisible object the filter bar's buttons write to (see
// usePoiFilters). Apply it to the map whenever it changes, and once more as
// soon as the map itself becomes ready, in case a button was clicked before
// createMap() resolved.
const { poiVisible } = usePoiFilters()

function applyPoiVisibility() {
  if (!campus.value) return
  for (const [layerId, visible] of Object.entries(poiVisible)) {
    campus.value.setPoiLayerVisible(layerId, visible)
  }
}

watch(poiVisible, applyPoiVisibility, { deep: true })
watch(campus, applyPoiVisibility)

/** A GPS fix farther than this from every path node is treated as "not on campus" (meters). */
const MAX_LOCATION_METERS = 250

/** Turns a building id into a graph node id. Without API data the id is used as is. */
function nodeIdFor(buildingId: string): string | null {
  if (!campusData.data.value) return buildingId
  return campusData.nodeForBuilding(buildingId)
}

/** Handles a route request from the search panel. */
function onRoute(request: RouteRequest) {
  if (!campus.value) return
  const toNode = nodeIdFor(request.toId)
  if (!toNode) {
    campus.value.showMessage('That building has no path nearby yet')
    return
  }

  if (request.fromId === null) {
    routeFromCurrentLocation(toNode, request)
    return
  }

  const fromNode = nodeIdFor(request.fromId)
  if (!fromNode) {
    campus.value.showMessage('That building has no path nearby yet')
    return
  }
  campus.value.showRoute(fromNode, toNode, request.mode, request.ada, request.avoidStreets)
}

/** Uses the device location as the start. Needs API data to find the nearest path node. */
function routeFromCurrentLocation(toNode: string, request: RouteRequest) {
  const data = campusData.data.value
  if (!data) {
    // "Current location" isn't available without the graph data
    console.warn('Current location routing not implemented')
    return
  }
  const map = campus.value
  if (!map) return
  if (!('geolocation' in navigator)) {
    map.showMessage('Pick a starting building. This browser cannot share your location')
    return
  }
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const hit = closestNode(data.nodes, pos.coords.longitude, pos.coords.latitude)
      if (!hit || hit.distance > MAX_LOCATION_METERS) {
        map.showMessage('You do not seem to be on campus. Pick a starting building')
        return
      }
      map.showRoute(hit.node.id, toNode, request.mode, request.ada, request.avoidStreets)
    },
    () => map.showMessage('Could not get your location. Pick a starting building'),
    { enableHighAccuracy: true, timeout: 10000 },
  )
}

/** Handles a mode or ADA change from the search panel. */
function onOptions(options: { mode: TravelMode; ada: boolean; avoidStreets: boolean }) {
  campus.value?.setOptions(options.mode, options.ada, options.avoidStreets)
}

/** checks to see of map container is rendered **/
onMounted(async () => {
  if (!mapEl.value) {
    console.error('Map container not rendered')
    return
  }

  // Load the POI categories from the API first, same as the building/path
  // graph below. Each category falls back to its own static GeoJSON file
  // (see POI_LAYERS in services/map.ts) if this fails, so a POI API hiccup
  // never blocks the map itself from loading.
  let poiData: Awaited<ReturnType<typeof fetchPoiData>> | undefined
  try {
    poiData = await fetchPoiData()
  } catch (err) {
    console.warn('POI API fetch failed, falling back to static GeoJSON files:', err)
  }

  try {
    // structuredClone so each mount gets its own copy of the style object,
    // since createMap adds to it.
    // Load the buildings and path graph from the API first. If that fails, the
    // map falls back to the static files and the search to the static list.
    const data = await campusData.load()
    campus.value = await createMap(mapEl.value, structuredClone(rawStyle), data, poiData)
  } catch (err) {
    console.error('createMap failed:', err)
  }
})

onUnmounted(() => {
  // Free the WebGL context and the map's resources when leaving the page.
  campus.value?.map.remove()
  campus.value = null
})
</script>

<template>
  <div class="map-container">
    <SearchPanel @route="onRoute" @options="onOptions" />
    <div id="map" ref="mapEl"></div>
  </div>
</template>

<style scoped>
.map-container {
  position: relative;
  width: 100%;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  overscroll-behavior: none;
}

#map {
  width: 100%;
  height: 100%;
  touch-action: pan-x pan-y;
}

/* Keep MapLibre attribution visible and pinned at bottom-right */
:deep(.maplibregl-ctrl-bottom-right) {
  position: absolute !important;
  bottom: 12px !important;
  right: 6px !important;
  z-index: 1000 !important;
}

:deep(.maplibregl-ctrl-attrib) {
  background: rgba(255, 255, 255, 0.92) !important;
  padding: 4px 8px !important;
  border-radius: 4px !important;
  font-size: 12px !important;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2) !important;
  display: block !important;
}

/* Mobile adjustments */
@media (max-width: 768px) {
/* Keep MapLibre attribution visible and pinned at bottom-right */
:deep(.maplibregl-ctrl-bottom-right) {
  position: absolute !important;
  bottom: 36px !important;
  right: 10px !important;
  z-index: 1000 !important;
}

:deep(.maplibregl-ctrl-attrib) {
  background: rgba(255, 255, 255, 0.92) !important;
  padding: 4px 8px !important;
  border-radius: 4px !important;
  font-size: 12px !important;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.2) !important;
}

:deep(.maplibregl-ctrl-attrib a) {
  word-break: break-word;
}

/* Mobile adjustments */
@media (max-width: 768px) {
  :deep(.maplibregl-ctrl-bottom-right) {
    /* Raise above bottom safe area (or above a mobile bottom panel if needed) */
    bottom: calc(8px + env(safe-area-inset-bottom, 0px)) !important;
    right: calc(4px + env(safe-area-inset-right, 0px)) !important;
    max-width: calc(100vw - 8px);
  }

  :deep(.maplibregl-ctrl-attrib) {
    font-size: 11px !important;
    padding: 3px 6px !important;
    max-width: calc(100vw - 16px);
    box-sizing: border-box;
  }

  :deep(.maplibregl-ctrl-attrib .maplibregl-ctrl-attrib-inner) {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  :deep(.maplibregl-ctrl-top-right) {
    top: calc(8px + env(safe-area-inset-top, 0px)) !important;
    right: calc(8px + env(safe-area-inset-right, 0px)) !important;
  }

  :deep(.maplibregl-ctrl-top-right .maplibregl-ctrl-group button) {
    width: 36px;
    height: 36px;
  }
}
}
</style>