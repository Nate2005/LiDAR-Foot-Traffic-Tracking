/**
 * Loads the campus data (buildings, path intersections, pathway segments) either
 * from the backend API or from static GeoJSON files under public/ (copied to
 * dist/ on build), controlled by a boolean flag.
 */
import { buildings as staticBuildings } from '../data/buildings'
import type { Building } from '../types/route'
import type { Position, WalkwayFeature, WalkwaysGeoJSON } from './router'

/** Where the API lives. Override with VITE_API_BASE when building. */
export const API_BASE: string = import.meta.env?.VITE_API_BASE ?? '/api'

/** A building whose outline is farther than this from every path node can't be routed to. */
export const MAX_ENTRANCE_METERS = 75

/** A node in the routing graph. Mirrors the shape of nodes.json. */
export interface NodeRecord {
  id: string
  lat: number
  lon: number
  type: string
  building?: string
  building_code?: string
  entrance_number?: number
}

type Geometry = { type: string; coordinates: unknown }

/** Row shapes returned by the API (only the fields used here). */
export interface ApiBuilding {
  building_id: number
  building_name: string
  building_code: string
  alt_name: string | null
  outline: Geometry | null
}

export interface ApiIntersection {
  intersection_id: number
  intersection_name: string
  name: string | null
  boundary: Geometry | null
}

export interface ApiPathway {
  pathway_id: number
  pathway_name: string
  boundary: Geometry | null
  length_m: number | null
  allow_riders: boolean | null
  allow_vehicles: boolean | null
  ada_accessible: boolean
  traffic_level?: 'low' | 'medium' | 'high' | null
  on_street?: boolean | null
}

export interface LoadCampusDataOptions {
  /** true = load from /api endpoints, false = load from static files in public/ */
  useApi?: boolean
  fetchFn?: typeof fetch
}

/** Everything the app needs, built from one set of API responses or static files. */
export interface CampusGraphData {
  /** Buildings that have a path node nearby, sorted by name. Only these can be routed to. */
  buildings: Building[]
  /** Every intersection as a node. */
  nodes: NodeRecord[]
  /** All pathways as two-way edges. */
  walkways: WalkwaysGeoJSON
  /** Pathways that riders may use, or null when the API doesn't say any are. */
  bikeways: WalkwaysGeoJSON | null
  /** Building id -> id of the graph node nearest its outline. */
  nodeForBuilding: Record<string, string>
  /** The node dots as GeoJSON, for the debug layer. */
  nodesGeoJSON: { type: 'FeatureCollection'; features: unknown[] }
}

interface GeoJsonFeature {
  type: 'Feature'
  geometry?: { type?: string; coordinates?: unknown }
  properties?: Record<string, unknown>
}

interface GeoJsonFeatureCollection {
  type: 'FeatureCollection'
  features?: GeoJsonFeature[]
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------

/** Straight-line distance in meters between two lon/lat points (haversine formula). */
export function haversine(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const R = 6371000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

/** True for a [lon, lat] pair of finite numbers. */
function isPosition(value: unknown): value is Position {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'number' &&
    Number.isFinite(value[0]) &&
    Number.isFinite(value[1])
  )
}

/** Every [lon, lat] position found anywhere inside a GeoJSON coordinates value. */
export function collectPositions(coordinates: unknown): Position[] {
  if (isPosition(coordinates)) return [[coordinates[0], coordinates[1]]]
  if (!Array.isArray(coordinates)) return []
  return coordinates.flatMap((c) => collectPositions(c))
}

/** Length in meters along a line. */
export function lineLength(coords: Position[]): number {
  let total = 0
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!
    const b = coords[i]!
    total += haversine(a[0], a[1], b[0], b[1])
  }
  return total
}

/** The node closest to a point and its distance in meters, or null for an empty list. */
export function closestNode(
  nodes: NodeRecord[],
  lon: number,
  lat: number,
): { node: NodeRecord; distance: number } | null {
  let best: NodeRecord | null = null
  let bestDist = Infinity
  for (const n of nodes) {
    const d = haversine(lon, lat, n.lon, n.lat)
    if (d < bestDist) {
      bestDist = d
      best = n
    }
  }
  return best ? { node: best, distance: bestDist } : null
}

function publicUrl(file: string): string {
  const base = import.meta.env?.BASE_URL ?? '/'
  return `${base.endsWith('/') ? base : `${base}/`}${file.replace(/^\/+/, '')}`
}

// ---------------------------------------------------------------------------
// Building the graph from API rows or static GeoJSON
// ---------------------------------------------------------------------------

/** Turns intersections into nodes. Rows without a Point location are skipped. */
export function toNodes(intersections: ApiIntersection[]): NodeRecord[] {
  const nodes: NodeRecord[] = []
  for (const row of intersections) {
    const point = row.boundary?.type === 'Point' ? row.boundary.coordinates : null
    if (!isPosition(point)) continue
    nodes.push({ id: row.intersection_name, lon: point[0], lat: point[1], type: 'intersection' })
  }
  return nodes
}

/** Turns a Point FeatureCollection (such as public/nodes.geojson) into NodeRecords. */
function geojsonNodesToRecords(fc: GeoJsonFeatureCollection): NodeRecord[] {
  const nodes: NodeRecord[] = []
  for (const f of fc.features ?? []) {
    const coords = f.geometry?.coordinates
    if (f.geometry?.type !== 'Point' || !isPosition(coords)) continue
    const props = f.properties ?? {}
    const id = String(props.id ?? props.node_id ?? props.intersection_name ?? nodes.length)
    nodes.push({
      id,
      lon: coords[0],
      lat: coords[1],
      type: typeof props.type === 'string' ? props.type : 'intersection',
    })
  }
  return nodes
}

/**
 * Reads the two node ids out of a pathway name such as "edge-N132-N137" or
 * "edge-2-9" (the import script names them edge-<from>-<to>). Returns null for
 * any other name.
 */
export function endpointsFromName(name: string): [string, string] | null {
  const match = /^edge-([^-]+)-([^-]+)$/.exec(name)
  return match ? [`node-${match[1]}`, `node-${match[2]}`] : null
}

/** Picks the line to draw for a pathway boundary, or null if it isn't a usable line. */
function lineOf(boundary: Geometry | null): Position[] | null {
  if (!boundary || boundary.type !== 'LineString') return null
  const coords = collectPositions(boundary.coordinates)
  return coords.length >= 2 ? coords : null
}

/**
 * Turns pathway rows into walkway features for the router. A pathway's two end
 * nodes come from its name; if the name doesn't say, the nearest nodes to the
 * line's two ends are used. Pathways that can't be placed on the graph are skipped.
 */
export function toWalkways(
  pathways: ApiPathway[],
  nodes: NodeRecord[],
): { all: WalkwaysGeoJSON; riders: WalkwaysGeoJSON } {
  const known = new Set(nodes.map((n) => n.id))
  const all: WalkwayFeature[] = []
  const riders: WalkwayFeature[] = []

  for (const p of pathways) {
    const coords = lineOf(p.boundary)
    if (!coords) continue

    let ends = endpointsFromName(p.pathway_name)
    if (!ends || !known.has(ends[0]) || !known.has(ends[1])) {
      const first = coords[0]!
      const last = coords[coords.length - 1]!
      const a = closestNode(nodes, first[0], first[1])
      const b = closestNode(nodes, last[0], last[1])
      if (!a || !b) continue
      ends = [a.node.id, b.node.id]
    }
    if (ends[0] === ends[1]) continue

    const feature: WalkwayFeature = {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: coords },
      properties: {
        id: p.pathway_name,
        start_node: ends[0],
        end_node: ends[1],
        weight_m: Math.round((p.length_m ?? lineLength(coords)) * 100) / 100,
        accessible: p.ada_accessible,
        traffic_level: p.traffic_level ?? undefined,
        on_street: p.on_street === true,
      },
    }
    all.push(feature)
    if (p.allow_riders === true) riders.push(feature)
  }

  return {
    all: { type: 'FeatureCollection', features: all },
    riders: { type: 'FeatureCollection', features: riders },
  }
}

/**
 * Turns building rows into search entries, keeping only those with a path node
 * within MAX_ENTRANCE_METERS of their outline. Returns the entries (sorted by
 * name) and the building -> node lookup.
 */
export function toBuildings(
  rows: ApiBuilding[],
  nodes: NodeRecord[],
  maxMeters: number = MAX_ENTRANCE_METERS,
): { buildings: Building[]; nodeForBuilding: Record<string, string> } {
  const buildings: Building[] = []
  const nodeForBuilding: Record<string, string> = {}

  for (const row of rows) {
    const outline = row.outline ? collectPositions(row.outline.coordinates) : []
    let bestNode: NodeRecord | null = null
    let bestDist = Infinity
    for (const [lon, lat] of outline) {
      const hit = closestNode(nodes, lon, lat)
      if (hit && hit.distance < bestDist) {
        bestDist = hit.distance
        bestNode = hit.node
      }
    }
    if (!bestNode || bestDist > maxMeters) continue

    const id = `b${row.building_id}`
    const building: Building = { id, name: row.building_name, code: row.building_code }
    if (row.alt_name) building.altName = row.alt_name
    buildings.push(building)
    nodeForBuilding[id] = bestNode.id
  }

  buildings.sort((a, b) => a.name.localeCompare(b.name))
  return { buildings, nodeForBuilding }
}

/** Builds everything the app needs from the three API responses. */
export function buildCampusData(
  apiBuildings: ApiBuilding[],
  intersections: ApiIntersection[],
  pathways: ApiPathway[],
): CampusGraphData {
  const nodes = toNodes(intersections)
  const { all, riders } = toWalkways(pathways, nodes)
  const { buildings, nodeForBuilding } = toBuildings(apiBuildings, nodes)
  return {
    buildings,
    nodes,
    walkways: all,
    bikeways: riders.features.length > 0 ? riders : null,
    nodeForBuilding,
    nodesGeoJSON: {
      type: 'FeatureCollection',
      features: nodes.map((n) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [n.lon, n.lat] },
        properties: { node_id: n.id },
      })),
    },
  }
}

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

/** GETs one API list and returns the parsed array. Throws on a network or HTTP error. */
async function getList<T>(path: string, fetchFn: typeof fetch): Promise<T[]> {
  const response = await fetchFn(`${API_BASE}${path}`, { headers: { Accept: 'application/json' } })
  if (!response.ok) {
    throw new Error(`Could not load ${API_BASE}${path}: HTTP ${response.status}`)
  }
  const data: unknown = await response.json()
  if (!Array.isArray(data)) {
    throw new Error(`${API_BASE}${path} did not return a list`)
  }
  return data as T[]
}

/** Loads campus data from static files in public/ (served from dist/ in prod). */
export async function loadStaticCampusData(
  fetchFn: typeof fetch = fetch,
): Promise<CampusGraphData> {
  const [nodesRes, walkwaysRes] = await Promise.all([
    fetchFn(publicUrl('nodes.geojson')),
    fetchFn(publicUrl('walkways.geojson')),
  ])
  if (!nodesRes.ok || !walkwaysRes.ok) {
    throw new Error(`Static graph fetch failed: ${nodesRes.status} / ${walkwaysRes.status}`)
  }

  const [nodesFc, walkwaysFc] = (await Promise.all([
    nodesRes.json(),
    walkwaysRes.json(),
  ])) as [GeoJsonFeatureCollection, WalkwaysGeoJSON]

  const nodes = geojsonNodesToRecords(nodesFc)
  const walkways: WalkwaysGeoJSON = {
    type: 'FeatureCollection',
    features: (walkwaysFc.features ?? []) as WalkwayFeature[],
  }
  const sortedBuildings = [...staticBuildings].sort((a, b) => a.name.localeCompare(b.name))

  return {
    buildings: sortedBuildings,
    nodes,
    walkways,
    bikeways: null,
    nodeForBuilding: {},
    nodesGeoJSON: {
      type: 'FeatureCollection',
      features: nodes.map((n) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [n.lon, n.lat] },
        properties: { node_id: n.id },
      })),
    },
  }
}

/**
 * Fetches campus data from the API when `useApi` is true, or from static
 * GeoJSON files in `public/` when `useApi` is false.
 */
export async function fetchCampusData(
  options: LoadCampusDataOptions = {},
): Promise<CampusGraphData> {
  const { useApi = false, fetchFn = fetch } = options

  if (!useApi) {
    return loadStaticCampusData(fetchFn)
  }

  const [buildings, intersections, pathways] = await Promise.all([
    getList<ApiBuilding>('/buildings', fetchFn),
    getList<ApiIntersection>('/intersections', fetchFn),
    getList<ApiPathway>('/pathways', fetchFn),
  ])
  const data = buildCampusData(buildings, intersections, pathways)
  if (data.nodes.length === 0 || data.walkways.features.length === 0) {
    throw new Error('The API returned no path graph')
  }
  return data
}