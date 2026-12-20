/**
 * Routing entry point for the app. Holds one router per travel mode and
 * picks the right one for each request.
 *
 * walking -> walkways.geojson
 * ada -> walkways.geojson, skipping walkways marked inaccessible
 * bike -> bikeways.geojson (optional until that file exists)
 */

import {
  loadRouter,
  type CampusRouter,
  type RouteResult,
  type WalkwaysGeoJSON,
} from './router'

import type { TravelMode } from '../types/route'

export interface RoutingNetworks {
  walking: CampusRouter

  /** null until bikeways.geojson exists */
  bike: CampusRouter | null
}

/**
 * Fetches and parses a required GeoJSON file.
 *
 * The body is parsed regardless of content type because some servers return
 * application/octet-stream or text/plain for .geojson files.
 */
async function fetchRequiredGeoJSON(
  url: string,
): Promise<WalkwaysGeoJSON> {
  const response = await fetch(url, {
    cache: 'no-store',
  })

  const text = await response.text()

  if (!response.ok) {
    throw new Error(
      `Could not load ${url}: HTTP ${response.status} ${response.statusText}`,
    )
  }

  let data: unknown

  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(
      `Could not parse ${url} as JSON. ` +
        `Response starts with: ${text.slice(0, 100)}`,
    )
  }

  if (
    typeof data !== 'object' ||
    data === null ||
    !('type' in data) ||
    data.type !== 'FeatureCollection' ||
    !('features' in data) ||
    !Array.isArray(data.features)
  ) {
    throw new Error(`${url} is not a valid GeoJSON FeatureCollection`)
  }

  return data as WalkwaysGeoJSON
}

/**
 * Fetches an optional GeoJSON file.
 *
 * A missing file returns null. A present but invalid file throws so corrupt
 * GeoJSON is not silently ignored.
 */
async function fetchOptionalGeoJSON(
  url: string,
): Promise<WalkwaysGeoJSON | null> {
  const response = await fetch(url, {
    cache: 'no-store',
  })

  const contentType = response.headers.get('content-type') ?? ''

  // Vite may return index.html with status 200 for a missing public asset.
  if (response.status === 404 || contentType.includes('text/html')) {
    return null
  }

  const text = await response.text()

  if (!response.ok) {
    throw new Error(
      `Could not load ${url}: HTTP ${response.status} ${response.statusText}`,
    )
  }

  let data: unknown

  try {
    data = JSON.parse(text)
  } catch {
    throw new Error(
      `Could not parse ${url} as JSON. ` +
        `Response starts with: ${text.slice(0, 100)}`,
    )
  }

  if (
    typeof data !== 'object' ||
    data === null ||
    !('type' in data) ||
    data.type !== 'FeatureCollection' ||
    !('features' in data) ||
    !Array.isArray(data.features)
  ) {
    throw new Error(`${url} is not a valid GeoJSON FeatureCollection`)
  }

  return data as WalkwaysGeoJSON
}

/**
 * Loads both networks in parallel.
 * Walking is required. Bike is optional until bikeways.geojson exists.
 */
export async function loadNetworks(): Promise<RoutingNetworks> {
  const [walkData, bikeData] = await Promise.all([
    fetchRequiredGeoJSON('/walkways.geojson'),
    fetchOptionalGeoJSON('/bikeways.geojson'),
  ])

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
  avoidStreets: boolean,
): RouteResult | null {
  if (mode === 'bike') {
    return networks.bike?.route(fromNode, toNode) ?? null
  }

  return networks.walking.route(fromNode, toNode, {
    accessibleOnly: ada,
    avoidStreets,
  })
}
