import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { loadNetworks, findRoute } from '../services/routing'

const walkways = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[0, 0], [1, 0]] },
      properties: { id: 'ab', start_node: 'A', end_node: 'B', weight_m: 10 },
    },
  ],
}
const bikeways = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [[0, 0], [5, 0]] },
      properties: { id: 'bike-ab', start_node: 'A', end_node: 'B', weight_m: 99 },
    },
  ],
}

/** Builds a fetch response. Defaults to JSON with status 200. */
function reply(body: string, init: { status?: number; type?: string } = {}) {
  return new Response(body, {
    status: init.status ?? 200,
    headers: { 'content-type': init.type ?? 'application/json' },
  })
}

/** Makes fetch answer by URL. Unlisted URLs answer like Vite: index.html with a 200. */
function mockFetch(routes: Record<string, () => Response>) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => (routes[url] ?? (() => reply('<html></html>', { type: 'text/html' })))()),
  )
}

describe('loadNetworks', () => {
  beforeEach(() => vi.unstubAllGlobals())
  afterEach(() => vi.unstubAllGlobals())

  it('loads walking and bike networks when both files exist', async () => {
    mockFetch({
      '/walkways.geojson': () => reply(JSON.stringify(walkways)),
      '/bikeways.geojson': () => reply(JSON.stringify(bikeways)),
    })
    const n = await loadNetworks()
    expect(n.walking.walkwayCount).toBe(1)
    expect(n.bike?.walkwayCount).toBe(1)
  })

  it('bypasses the browser cache so edited data shows up', async () => {
    mockFetch({ '/walkways.geojson': () => reply(JSON.stringify(walkways)) })
    await loadNetworks()
    const calls = vi.mocked(fetch).mock.calls
    expect(calls.every(([, init]) => (init as RequestInit).cache === 'no-store')).toBe(true)
  })

  it('accepts GeoJSON served with a non-JSON content type', async () => {
    mockFetch({
      '/walkways.geojson': () => reply(JSON.stringify(walkways), { type: 'application/octet-stream' }),
    })
    const n = await loadNetworks()
    expect(n.walking.walkwayCount).toBe(1)
  })

  describe('bike network is optional', () => {
    it('is null when the file returns 404', async () => {
      mockFetch({
        '/walkways.geojson': () => reply(JSON.stringify(walkways)),
        '/bikeways.geojson': () => reply('not found', { status: 404, type: 'text/plain' }),
      })
      expect((await loadNetworks()).bike).toBeNull()
    })

    it('is null when the dev server answers with index.html', async () => {
      mockFetch({ '/walkways.geojson': () => reply(JSON.stringify(walkways)) })
      expect((await loadNetworks()).bike).toBeNull()
    })

    it('throws when the file exists but is corrupt, instead of hiding it', async () => {
      mockFetch({
        '/walkways.geojson': () => reply(JSON.stringify(walkways)),
        '/bikeways.geojson': () => reply('{ broken'),
      })
      await expect(loadNetworks()).rejects.toThrow(/Could not parse \/bikeways\.geojson/)
    })

    it('throws when the file is JSON but not a FeatureCollection', async () => {
      mockFetch({
        '/walkways.geojson': () => reply(JSON.stringify(walkways)),
        '/bikeways.geojson': () => reply(JSON.stringify({ hello: 'world' })),
      })
      await expect(loadNetworks()).rejects.toThrow(/not a valid GeoJSON FeatureCollection/)
    })

    it('throws on a server error rather than treating it as missing', async () => {
      mockFetch({
        '/walkways.geojson': () => reply(JSON.stringify(walkways)),
        '/bikeways.geojson': () => reply('boom', { status: 500, type: 'text/plain' }),
      })
      await expect(loadNetworks()).rejects.toThrow(/HTTP 500/)
    })
  })

  describe('walking network is required', () => {
    it('throws when the file is missing (404)', async () => {
      mockFetch({ '/walkways.geojson': () => reply('nope', { status: 404, type: 'text/plain' }) })
      await expect(loadNetworks()).rejects.toThrow(/Could not load \/walkways\.geojson: HTTP 404/)
    })

    it('throws a clear error when the dev server answers with index.html', async () => {
      mockFetch({})
      await expect(loadNetworks()).rejects.toThrow(/Could not parse \/walkways\.geojson.*<html>/)
    })

    it('throws when the file is not a FeatureCollection', async () => {
      mockFetch({ '/walkways.geojson': () => reply(JSON.stringify({ type: 'Feature' })) })
      await expect(loadNetworks()).rejects.toThrow(/not a valid GeoJSON FeatureCollection/)
    })

    it('throws when features is not an array', async () => {
      mockFetch({
        '/walkways.geojson': () => reply(JSON.stringify({ type: 'FeatureCollection', features: {} })),
      })
      await expect(loadNetworks()).rejects.toThrow(/not a valid GeoJSON FeatureCollection/)
    })

    it('throws when the file is the JSON value null', async () => {
      mockFetch({ '/walkways.geojson': () => reply('null') })
      await expect(loadNetworks()).rejects.toThrow(/not a valid GeoJSON FeatureCollection/)
    })
  })
})

describe('findRoute', () => {
  afterEach(() => vi.unstubAllGlobals())

  async function networks(withBike: boolean) {
    mockFetch({
      '/walkways.geojson': () => reply(JSON.stringify(walkways)),
      ...(withBike ? { '/bikeways.geojson': () => reply(JSON.stringify(bikeways)) } : {}),
    })
    return loadNetworks()
  }

  it('uses the walking network for walking', async () => {
    expect(findRoute(await networks(true), 'A', 'B', 'walking', false, false)!.distance).toBe(10)
  })

  it('uses the walking network for ADA', async () => {
    expect(findRoute(await networks(true), 'A', 'B', 'walking', true, false)!.distance).toBe(10)
  })

  it('uses the bike network for bike', async () => {
    expect(findRoute(await networks(true), 'A', 'B', 'bike', false, false)!.distance).toBe(99)
  })

  it('returns null for bike when there is no bike network', async () => {
    expect(findRoute(await networks(false), 'A', 'B', 'bike', false, false)).toBeNull()
  })

  it('returns null for unknown nodes', async () => {
    expect(findRoute(await networks(true), 'A', 'Z', 'walking', false, false)).toBeNull()
  })
})
