import { describe, it, expect, vi } from 'vitest'
import small from './fixtures/campus-api-small.json'
import {
  buildCampusData,
  endpointsFromName,
  fetchCampusData,
  closestNode,
  toNodes,
  toWalkways,
  toBuildings,
  type ApiBuilding,
  type ApiIntersection,
  type ApiPathway,
} from '../services/campusApi'
import { loadRouter } from '../services/router'

const api = small as unknown as {
  buildings: ApiBuilding[]
  intersections: ApiIntersection[]
  pathways: ApiPathway[]
}

const point = (id: number, name: string, lon: number, lat: number): ApiIntersection => ({
  intersection_id: id,
  intersection_name: name,
  name: null,
  boundary: { type: 'Point', coordinates: [lon, lat] },
})

describe('endpointsFromName', () => {
  it('reads both ends from an edge name', () => {
    expect(endpointsFromName('edge-N132-N137')).toEqual(['node-N132', 'node-N137'])
    expect(endpointsFromName('edge-2-9')).toEqual(['node-2', 'node-9'])
  })
  it('returns null for other names', () => {
    expect(endpointsFromName('sidewalk')).toBeNull()
    expect(endpointsFromName('edge-1')).toBeNull()
  })
})

describe('toNodes', () => {
  it('turns Point intersections into nodes and skips the rest', () => {
    const rows: ApiIntersection[] = [
      point(1, 'node-1', -119.8, 39.5),
      { intersection_id: 2, intersection_name: 'node-2', name: null, boundary: null },
      {
        intersection_id: 3,
        intersection_name: 'node-3',
        name: null,
        boundary: { type: 'LineString', coordinates: [] },
      },
    ]
    expect(toNodes(rows)).toEqual([
      { id: 'node-1', lon: -119.8, lat: 39.5, type: 'intersection' },
    ])
  })
})

describe('toWalkways', () => {
  const nodes = toNodes([point(1, 'node-1', -119.8, 39.5), point(2, 'node-2', -119.799, 39.5)])
  const line = { type: 'LineString', coordinates: [[-119.8, 39.5], [-119.799, 39.5]] }
  const row = (over: Partial<ApiPathway>): ApiPathway => ({
    pathway_id: 1,
    pathway_name: 'edge-1-2',
    boundary: line,
    length_m: 85,
    allow_riders: null,
    allow_vehicles: null,
    ada_accessible: false,
    ...over,
  })

  it('takes the end nodes from the name and copies length and ADA flag', () => {
    const { all } = toWalkways([row({ ada_accessible: true })], nodes)
    expect(all.features).toHaveLength(1)
    expect(all.features[0]!.properties).toMatchObject({
      start_node: 'node-1',
      end_node: 'node-2',
      weight_m: 85,
      accessible: true,
    })
  })

  it('falls back to the nearest nodes when the name does not say', () => {
    const { all } = toWalkways([row({ pathway_name: 'Main Walk' })], nodes)
    expect(all.features[0]!.properties).toMatchObject({ start_node: 'node-1', end_node: 'node-2' })
  })

  it('measures the line when length_m is missing', () => {
    const { all } = toWalkways([row({ length_m: null })], nodes)
    expect(all.features[0]!.properties.weight_m).toBeGreaterThan(80)
    expect(all.features[0]!.properties.weight_m).toBeLessThan(90)
  })

  it('skips pathways with no usable line or the same node at both ends', () => {
    const { all } = toWalkways(
      [row({ boundary: null }), row({ pathway_name: 'edge-1-1' }), row({ boundary: { type: 'Point', coordinates: [0, 0] } })],
      nodes,
    )
    expect(all.features).toHaveLength(0)
  })

  it('collects rider pathways separately', () => {
    const { all, riders } = toWalkways([row({ allow_riders: true }), row({ pathway_id: 2, pathway_name: 'edge-2-1' })], nodes)
    expect(all.features).toHaveLength(2)
    expect(riders.features).toHaveLength(1)
  })
})

describe('toBuildings', () => {
  const nodes = toNodes([point(1, 'node-1', -119.8, 39.5)])
  const sq = (lon: number, lat: number) => ({
    type: 'Polygon',
    coordinates: [[[lon, lat], [lon + 0.0001, lat], [lon + 0.0001, lat + 0.0001], [lon, lat]]],
  })
  const b = (id: number, name: string, lon: number, lat: number, alt: string | null = null): ApiBuilding => ({
    building_id: id,
    building_name: name,
    building_code: `B${id}`,
    alt_name: alt,
    outline: sq(lon, lat),
  })

  it('keeps nearby buildings, maps them to a node and sorts by name', () => {
    const out = toBuildings([b(2, 'Zeta Hall', -119.8001, 39.5, 'Old Zeta'), b(1, 'Alpha Hall', -119.8, 39.5001)], nodes)
    expect(out.buildings.map((x) => x.name)).toEqual(['Alpha Hall', 'Zeta Hall'])
    expect(out.buildings[1]).toMatchObject({ id: 'b2', code: 'B2', altName: 'Old Zeta' })
    expect(out.nodeForBuilding).toEqual({ b1: 'node-1', b2: 'node-1' })
  })

  it('drops buildings that are too far from any node or have no outline', () => {
    const far = b(3, 'Far Hall', -119.79, 39.51)
    const none: ApiBuilding = { ...b(4, 'Ghost', 0, 0), outline: null }
    expect(toBuildings([far, none], nodes).buildings).toEqual([])
  })
})

describe('closestNode', () => {
  it('returns null for no nodes and the nearest node otherwise', () => {
    expect(closestNode([], 0, 0)).toBeNull()
    const nodes = toNodes([point(1, 'a', -119.8, 39.5), point(2, 'b', -119.7, 39.5)])
    expect(closestNode(nodes, -119.701, 39.5)!.node.id).toBe('b')
  })
})

describe('real data from the API (small default graph)', () => {
  const data = buildCampusData(api.buildings, api.intersections, api.pathways)

  it('builds the whole graph', () => {
    expect(data.nodes).toHaveLength(39)
    expect(data.walkways.features).toHaveLength(42)
    expect(data.nodesGeoJSON.features).toHaveLength(39)
  })

  it('has no bike network because the database does not say who may ride', () => {
    expect(data.bikeways).toBeNull()
  })

  it('has searchable buildings, all mapped to real nodes', () => {
    expect(data.buildings.length).toBeGreaterThan(10)
    const ids = new Set(data.nodes.map((n) => n.id))
    for (const b of data.buildings) expect(ids.has(data.nodeForBuilding[b.id]!)).toBe(true)
  })

  it('routes between Pennington Engineering and Davidson Math and Science', () => {
    const find = (part: string) => data.buildings.find((b) => b.name.includes(part))!
    const from = find('Pennington Engineering')
    const to = find('Davidson')
    expect(from).toBeDefined()
    expect(to).toBeDefined()
    const router = loadRouter(data.walkways)
    const route = router.route(data.nodeForBuilding[from.id]!, data.nodeForBuilding[to.id]!)
    expect(route).not.toBeNull()
    expect(route!.distance).toBeGreaterThan(0)
  })

  it('finds no ADA route while every pathway is unverified', () => {
    const router = loadRouter(data.walkways)
    const [a, b] = [data.nodes[0]!.id, data.nodes[5]!.id]
    expect(router.route(a, b)).not.toBeNull()
    expect(router.route(a, b, { accessibleOnly: true })).toBeNull()
  })
})

describe('fetchCampusData', () => {
  const respond = (url: string) => {
    const body = url.endsWith('/buildings')
      ? api.buildings
      : url.endsWith('/intersections')
        ? api.intersections
        : api.pathways
    return new Response(JSON.stringify(body), { status: 200 })
  }

  it('calls the three endpoints under /api and builds the data', async () => {
    const fetchFn = vi.fn(async (url: string) => respond(url)) as unknown as typeof fetch
    const data = await fetchCampusData({ useApi: true, fetchFn })
    const urls = vi.mocked(fetchFn).mock.calls.map((c) => c[0])
    expect(urls.sort()).toEqual(['/api/buildings', '/api/intersections', '/api/pathways'])
    expect(data.nodes).toHaveLength(39)
  })

  it('rejects on an HTTP error', async () => {
    const fetchFn = (async () => new Response('nope', { status: 500 })) as unknown as typeof fetch
    await expect(fetchCampusData({ useApi: true, fetchFn })).rejects.toThrow(/HTTP 500/)
  })

  it('rejects when a response is not a list', async () => {
    const fetchFn = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    await expect(fetchCampusData({ useApi: true, fetchFn })).rejects.toThrow(/did not return a list/)
  })

  it('rejects when the graph is empty', async () => {
    const fetchFn = (async () => new Response('[]', { status: 200 })) as unknown as typeof fetch
    await expect(fetchCampusData({ useApi: true, fetchFn })).rejects.toThrow(/no path graph/)
  })
})
