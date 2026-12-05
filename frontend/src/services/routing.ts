/**
 * Routing entry point for the app. Holds one router per travel mode and
 * picks the right one for each request.
 *
 *   walking -> walkways.geojson
 *   ada     -> walkways.geojson, skipping walkways marked inaccessible
 *   bike    -> bikeways.geojson (optional until that file exists)
 */
import { loadRouter, type CampusRouter, type RouteResult, type WalkwaysGeoJSON } from './router'
import type { TravelMode } from '../types/route'

export interface RoutingNetworks {
  walking: CampusRouter
  /** null until bikeways.geojson exists */
  bike: CampusRouter | null
}

/**
 * Fetches a GeoJSON file and returns it parsed, or null if it isn't available.
 *
 * Checks the content type as well as the status code. Vite's dev server answers
 * unknown paths with index.html and a 200 status, so res.ok alone can't tell
 * a missing file from a real one.
 */
async function fetchJsonOrNull<T>(url: string): Promise<T | null> {
  const res = await fetch(url)
  const type = res.headers.get('content-type') ?? ''
  if (!res.ok || type.includes('text/html')) return null
  return (await res.json()) as T
}

/**
 * Loads both networks in parallel. Walking is required and throws if missing.
 * Bike is optional; without it, bike requests return no route.
 */
export async function loadNetworks(): Promise<RoutingNetworks> {
  const [walkData, bikeData] = await Promise.all([
    fetchJsonOrNull<WalkwaysGeoJSON>('/walkways.geojson'),
    fetchJsonOrNull<WalkwaysGeoJSON>('/bikeways.geojson'),
  ])
  if (!walkData) throw new Error('Could not load /walkways.geojson')
  return {
    walking: loadRouter(walkData),
    bike: bikeData ? loadRouter(bikeData) : null,
  }
}

/**
 * Finds a route between two node IDs for the selected mode.
 * Returns null when there is no route for that mode.
 */
export function findRoute(
  networks: RoutingNetworks,
  fromNode: string,
  toNode: string,
  mode: TravelMode,
  ada: boolean,
): RouteResult | null {
  if (mode === 'bike') {
    return networks.bike?.route(fromNode, toNode) ?? null
  }
  // Walking, or ADA (walking with inaccessible walkways excluded)
  return networks.walking.route(fromNode, toNode, { accessibleOnly: ada })
}