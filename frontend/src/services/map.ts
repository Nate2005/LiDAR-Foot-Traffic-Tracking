/**
 * Creates the MapLibre map and the route-drawing controls.
 *
 * Clicking the map picks a start and end node (snapped to the nearest node
 * within MAX_SNAP_METERS). The search panel can instead call showRoute() with
 * node IDs directly. Both paths end in draw(), which updates the markers,
 * the route line, and the status box.
 */
import { PMTiles, Protocol } from 'pmtiles'
import * as maplibregl from 'maplibre-gl'
import type { StyleSpecification, GeoJSONSource } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'

import type { NodeId, RouteResult } from './router'
import { loadNetworks, findRoute, type RoutingNetworks } from './routing'
import { loadRouter } from './router'
import type { NodeRecord, CampusGraphData, PointCollection } from './campusApi'
import type { TravelMode } from '../types/route'

/** Route line color for each mode. ADA takes priority over the mode color. */
const ROUTE_COLORS = {
  walking: '#ff0000', // red
  bike: '#ff8c00',    // orange
  ada: '#7fd8ff',     // light blue
} as const

// ** Traffic Colors **//
const TRAFFIC_COLORS = {
  low: '#2ecc71',     // green
  medium: '#f1c40f',  // yellow
  high: '#e74c3c',    // red
  unknown: '#1500ff', // your current default blue
} as const

function routeColor(mode: TravelMode, ada: boolean): string {
  return ada ? ROUTE_COLORS.ada : ROUTE_COLORS[mode]
}

/** One filterable point-of-interest layer (restrooms, AEDs, etc.). */
export interface PoiLayerConfig {
  /** Also used as the MapLibre source id and layer id. */
  id: string
  /** Shown on the filter bar button. */
  label: string
  /** Dot color for this category, also used for the filter bar button. */
  color: string
  /** Where the GeoJSON FeatureCollection of Point features is served from. */
  url: string
  /** Whether the layer starts out visible. */
  visible: boolean
}

/**
 * The POI categories shown on the map. Edit this list to add/remove a
 * category. MapView.vue imports this to build its filter bar, so the bar
 * stays in sync with whatever is actually drawn on the map.
 */
export const POI_LAYERS: PoiLayerConfig[] = [
  { id: 'poi-restrooms', label: 'Restrooms', color: '#2d7dd2', url: '/restrooms.geojson', visible: true },
  { id: 'poi-lactation', label: 'Lactation Spots', color: '#9b59b6', url: '/lactation-spots.geojson', visible: true },
  { id: 'poi-aeds', label: 'AEDs', color: '#e63946', url: '/aeds.geojson', visible: true },
  { id: 'poi-emergency-phones', label: 'Emergency Phones', color: '#f4a100', url: '/emergency-phones.geojson', visible: true },
]

/** The object returned by createMap(). The page uses it to control the map. */
export interface CampusMap {
  /** The underlying MapLibre instance. Call map.remove() when the page unmounts. */
  map: maplibregl.Map
  /** Draw a route between two node IDs using the given mode and ADA setting. */
  showRoute(fromNodeId: NodeId, toNodeId: NodeId, mode: TravelMode, ada: boolean,avoidStreets: boolean ): void
  /** Change mode or ADA. Redraws the current route if there is one. */
  setOptions(mode: TravelMode, ada: boolean, avoidStreets: boolean): void
  /** Clear the start and end points and the route. */
  clear(): void
  /** Shows a short message in the status box (for example "No route found"). */
  showMessage(text: string): void
  /** Shows or hides one POI category by id (see POI_LAYERS), e.g. 'poi-restrooms'. */
  setPoiLayerVisible(layerId: string, visible: boolean): void
}

/** A map click farther than this from any node is ignored (meters). */
const MAX_SNAP_METERS = 40

/** Empty GeoJSON collection, used to clear a layer. */
const EMPTY_FC = { type: 'FeatureCollection' as const, features: [] }

const MODE_LABEL: Record<TravelMode, string> = {
  walking: 'Walking',
  bike: 'Bike',
}

/** Straight-line distance in meters between two lon/lat points (haversine formula). */
function haversine(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

/**
 * Returns the node closest to a point, or null if nothing is within MAX_SNAP_METERS.
 * Checks every node, which is fine for about 554 nodes.
 */
function nearestNode(nodes: NodeRecord[], lng: number, lat: number): NodeRecord | null {
  let best: NodeRecord | null = null
  let bestDist = Infinity
  for (const n of nodes) {
    const d = haversine(lng, lat, n.lon, n.lat)
    if (d < bestDist) {
      bestDist = d
      best = n
    }
  }
  return best && bestDist <= MAX_SNAP_METERS ? best : null
}

/** Human-readable name for a node: building name for entrances, otherwise the ID. */
function nodeLabel(n: NodeRecord): string {
  if (n.building) {
    return n.entrance_number ? `${n.building} (entrance ${n.entrance_number})` : n.building
  }
  return n.id
}

/** Wraps a route in a GeoJSON Feature for the map source. Empty if there's no route. */
function toFeature(route: RouteResult | null) {
  return route
    ? { type: 'Feature' as const, geometry: route.geometry, properties: {} }
    : EMPTY_FC
}

/**
 * Builds the map, loads routing data, and wires up clicks and status.
 * Resolves once the map object exists. Layers are added after the style loads.
 */
export async function createMap(
  container: string | HTMLElement,
  style: StyleSpecification,
  data?: CampusGraphData | null,
  poiData?: Record<string, PointCollection> | null,
): Promise<CampusMap> {
  // Use the graph loaded from the API when given. Otherwise load the
  // routing files from the static folder, as before.
  let networks: RoutingNetworks
  let nodes: NodeRecord[]
  if (data) {
    networks = {
      walking: loadRouter(data.walkways),
      bike: data.bikeways ? loadRouter(data.bikeways) : null,
    }
    nodes = data.nodes
  } else {
    ;[networks, nodes] = await Promise.all([
      loadNetworks(),
      fetch('/nodes.json').then(r => r.json()).then(j => j.nodes as NodeRecord[]),
    ])
  }
  const nodeById = new Map(nodes.map(n => [n.id, n]))

  // Register the PMTiles protocol so the basemap can read unr.pmtiles.
  const archiveUrl = '/unr.pmtiles'
  const protocol = new Protocol({ metadata: true })
  const archive = new PMTiles(archiveUrl)
  protocol.add(archive)
  maplibregl.addProtocol('pmtiles', protocol.tile)
  await archive.getHeader()

  // Point the style's "unr" source at the PMTiles archive.
  style.sources.unr = {
    type: 'vector',
    url: `pmtiles://${archiveUrl}`
  }

  maplibregl.setWorkerUrl('/maplibre-gl-worker.mjs')

  const map = new maplibregl.Map({
    container,
    style,
    center: [-119.81452, 39.53860],
    zoom: 16,
    minZoom: 15,
    maxZoom: 19,
    attributionControl: false
  })

  const attributionControl = new maplibregl.AttributionControl({
    compact: false, // Ensures it stays expanded and clearly visible rather than collapsing into an info icon
    customAttribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
  })
  map.addControl(attributionControl, 'bottom-right')

  // Current selection and travel options, used for routing
  let start: NodeRecord | null = null
  let end: NodeRecord | null = null
  let mode: TravelMode = 'walking'
  let ada = false
  let avoidStreets = false 

  /**
   * Note that this status box was used for debug routes, kept if needed
   **/

  // Status box for info on routes (hidden until a route exists)
  const status = document.createElement('div')
  status.style.cssText =
    'display:none;position:absolute;top:170px;left:10px;background:white;padding:6px 10px;' +
    'z-index:1000;font:14px sans-serif;border-radius:4px;max-width:680px'
  map.getContainer().appendChild(status)

  /** Hides and clears the status box when there is no route to display. */
  function hideStatus() {
    status.style.display = 'none'
    status.innerHTML = ''
  }

  /** Replaces the status box contents with the given lines plus a Clear button. */
  function setStatus(lines: string[]) {
    status.style.display = 'block'
    status.innerHTML = ''
    for (const line of lines) {
      const div = document.createElement('div')
      div.textContent = line
      status.appendChild(div)
    }
    const btn = document.createElement('button')
    btn.textContent = 'Clear'
    btn.style.cssText = `
      margin-top: 6px;
      cursor: pointer;
      background-color: var(--unr-blue);
      border: 1px solid var(--unr-blue);
      color: var(--unr-white);
      padding: 4px 8px;
      border-radius: 4px;
    `
    btn.onclick = () => clear()
    status.appendChild(btn)
  }

  /** Label for the current option, for the status line (e.g. "ADA" or "Walking"). */
  function describeMode(): string {
    return ada ? 'ADA' : MODE_LABEL[mode]
  }

  /**
   * Redraws everything from the current state: start/end markers, the route
   * line and its color, and the status text. Safe to call at any time.
   */
  function draw() {
    // The layers don't exist until the style loads. addGraphLayers() calls draw() when they do.
    if (!map.getSource('campus-selection')) return

    // Markers: A for start, B for end.
    const markers = []
    if (start) {
      markers.push({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [start.lon, start.lat] },
        properties: { label: 'A' }
      })
    }
    if (end) {
      markers.push({
        type: 'Feature' as const,
        geometry: { type: 'Point' as const, coordinates: [end.lon, end.lat] },
        properties: { label: 'B' }
      })
    }
    ;(map.getSource('campus-selection') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: markers
    })

    // Without both endpoints there's no route yet.
    if (!start || !end) {
      ;(map.getSource('campus-route') as GeoJSONSource).setData(EMPTY_FC)
      map.setPaintProperty('campus-route', 'line-color', routeColor(mode, ada))
      hideStatus()
      return
    }

    // Both endpoints are set: compute and draw the route for the current mode.
    const route = findRoute(networks, start.id, end.id, mode, ada, avoidStreets)
    ;(map.getSource('campus-route') as GeoJSONSource).setData(toFeature(route))
    map.setPaintProperty('campus-route', 'line-color', routeColor(mode, ada))

    if (!route) {
      // With API data, say so, so a missing route isn't mistaken for a bug.
      // (ADA routes need segments marked accessible; bike routes need riders allowed.)
      if (data) setStatus([`No ${describeMode().toLowerCase()} route found between these places`])
      else hideStatus()
      return
    }

    setStatus([
      `${nodeLabel(start)} → ${nodeLabel(end)}`,
      `${describeMode()}: ${Math.round(route.distance)} m`,
    ])
  }

  /** Clears both endpoints and the route. */
  function clear() {
    start = null
    end = null
    draw()
  }

  /** Changes mode or ADA without changing the endpoints. */
  function setOptions(nextMode: TravelMode, nextAda: boolean,nextAvoidStreets: boolean) {
    mode = nextMode
    ada = nextAda
    avoidStreets = nextAvoidStreets
    draw()
  }

  /** Shows a message in the status box. A route draw or Clear removes it. */
  function showMessage(text: string) {
    setStatus([text])
  }

  /** Sets the endpoints from node IDs (used by the search panel). */
  function showRoute(fromNodeId: NodeId, toNodeId: NodeId, nextMode: TravelMode, nextAda: boolean, nextAvoidStreets: boolean) {
    const from = nodeById.get(fromNodeId)
    const to = nodeById.get(toNodeId)
    if (!from || !to) {
      hideStatus()
      return
    }
    start = from
    end = to
    mode = nextMode
    ada = nextAda
    avoidStreets = nextAvoidStreets  
    draw()
  }

  // Map clicks: the first click sets the start. The next click sets the end.
  // Clicking again after a full route starts a new one.
  map.on('click', e => {
    const node = nearestNode(nodes, e.lngLat.lng, e.lngLat.lat)
    if (!node) {
      return
    }
    if (!start || end) {
      start = node
      end = null
    } else {
      end = node
    }
    draw()
  })

  /**
   * Adds one colored-dot source/layer per POI category in POI_LAYERS. Uses
   * the fetched collection from the API when there is one for that category;
   * otherwise falls back to the static GeoJSON file at layer.url, the same
   * way the walkway/node layers fall back when `data` isn't given.
   */
  function addPoiLayers(map: maplibregl.Map) {
    for (const layer of POI_LAYERS) {
      const source = poiData?.[layer.id] ?? layer.url
      map.addSource(layer.id, { type: 'geojson', data: source })
      map.addLayer({
        id: layer.id,
        type: 'circle',
        source: layer.id,
        layout: { visibility: layer.visible ? 'visible' : 'none' },
        paint: {
          'circle-radius': 5,
          'circle-color': layer.color,
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#ffffff',
        },
      })
    }
  }

  /** Shows or hides one POI category by id. No-op if the layer isn't loaded yet. */
  function setPoiLayerVisible(layerId: string, visible: boolean) {
    if (!map.getLayer(layerId)) return
    map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none')
  }

  /** Adds the campus data layers and the route and selection layers. */
  function addGraphLayers(map: maplibregl.Map) {
    // Blue walkway lines (drawn beneath the nodes).
    map.addSource('campus-graph-edges', {
      type: 'geojson',
      data: data ? data.walkways : '/campus_graph_edges.geojson'
    })
    map.addLayer({
      id: 'campus-graph-edges',
      type: 'line',
      source: 'campus-graph-edges',
      paint: {
        'line-color': [
          'match',
          ['get', 'traffic_level'],
          'low', TRAFFIC_COLORS.low,
          'medium', TRAFFIC_COLORS.medium,
          'high', TRAFFIC_COLORS.high,
          TRAFFIC_COLORS.unknown,
        ],
        'line-width': 2,
      }
    })

    // Black node dots.
    map.addSource('campus-graph', {
      type: 'geojson',
      data: data ? data.nodesGeoJSON : '/campus_graph_connected.geojson'
    })
    map.addLayer({
      id: 'campus-graph-nodes',
      type: 'circle',
      source: 'campus-graph',
      paint: { 'circle-radius': 3, 'circle-color': '#000000' }
    })


    // The route line. Its color is set by draw(), so the default here doesn't matter.
    map.addSource('campus-route', { type: 'geojson', data: EMPTY_FC })
    map.addLayer({
      id: 'campus-route',
      type: 'line',
      source: 'campus-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ff0000', 'line-width': 5 }
    })

    // White rings marking the start and end points.
    map.addSource('campus-selection', { type: 'geojson', data: EMPTY_FC })
    map.addLayer({
      id: 'campus-selection',
      type: 'circle',
      source: 'campus-selection',
      paint: {
        'circle-radius': 9,
        'circle-color': '#ffffff',
        'circle-stroke-color': '#ff0000',
        'circle-stroke-width': 3
      }
    })

    addPoiLayers(map)

    draw()
  }

  // Add layers once the style is ready. If it's already loaded, add them now.
  if (map.isStyleLoaded()) {
    addGraphLayers(map)
  } else {
    map.once('load', () => addGraphLayers(map))
  }

  // Keep the view within campus.
  map.setMaxBounds([
    [-119.83, 39.53],
    [-119.80, 39.56]
  ])

  map.addControl(new maplibregl.NavigationControl(), 'top-right')

  return { map, showRoute, setOptions, clear, showMessage, setPoiLayerVisible }
}