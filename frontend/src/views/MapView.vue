<script setup lang="ts">
/**
- Map page. Creates the campus map on mount, forwards search results to it,
- and removes it on unmount.
 */
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'
import rawStyle from '../styles/style-unr'

import { createMap, type CampusMap } from '../services/map'
import type { RouteRequest, TravelMode } from '../types/route'

import SearchPanel from '../components/SearchPanel.vue'

/** The container element for the map. */
const mapEl = ref<HTMLDivElement | null>(null)
/**
- The map controller from createMap(). shallowRef stops Vue from making the
- MapLibre object reactive, which can break it.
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
    bottom: calc(20px + env(safe-area-inset-bottom, 0px)) !important;
    right: calc(8px + env(safe-area-inset-right, 0px)) !important;
    max-width: calc(100vw - 16px);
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