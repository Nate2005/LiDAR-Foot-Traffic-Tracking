<script setup lang="ts">
/**
 * Map page. Creates the campus map on mount, forwards search results to it,
 * and removes it on unmount.
 */
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import rawStyle from '../styles/style-unr'

import { createMap, type CampusMap } from '../services/map'
import type { RouteRequest, TravelMode } from '../types/route'

import SearchPanel from '../components/SearchPanel.vue'

/** The container element for the map. */
const mapEl = ref<HTMLDivElement | null>(null)
/**
 * The map controller from createMap(). shallowRef stops Vue from making the
 * MapLibre object reactive, which can break it.
 */
const campus = shallowRef<CampusMap | null>(null)

/** Handles a route request from the search panel. */
function onRoute(request: RouteRequest) {
  if (!campus.value) return
  if (request.fromId === null) {
    // "Current location" isn't wired up yet
    console.warn('Current location routing not implemented')
    return
  }
  campus.value.showRoute(request.fromId, request.toId, request.mode, request.ada)
}

/** Handles a mode or ADA change from the search panel. */
function onOptions(options: { mode: TravelMode; ada: boolean }) {
  campus.value?.setOptions(options.mode, options.ada)
}

/** checks to see of map container is rendered **/
onMounted(async () => {
  if (!mapEl.value) {
    console.error('Map container not rendered')
    return
  }
  try {
    // structuredClone so each mount gets its own copy of the style object,
    // since createMap adds to it.
    campus.value = await createMap(mapEl.value, structuredClone(rawStyle))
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

    <div class="attribution">
      © OpenStreetMap contributors
    </div>
  </div>
</template>

<style scoped>
.map-container {
  position: relative;
  height: 100vh;
}

#map {
  width: 100%;
  height: 100vh;
}

.attribution {
  position: absolute;
  bottom: 0px;
  right: 10px;
  background: rgba(255,255,255,.9);
  padding: 0px 0px;
  font-size: 12px;
  border-radius: 4px;
}
</style>