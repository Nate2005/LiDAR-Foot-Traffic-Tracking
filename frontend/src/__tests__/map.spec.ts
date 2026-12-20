import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest'

// ---------------------------------------------------------------------------
// Fakes. MapLibre needs WebGL, so replace it with a minimal stand-in that
// records what createMap() asks it to do. Routing is NOT faked: the real
// router runs over a tiny test graph, so these tests cover the whole path from
// a click or showRoute() call to what ends up on the map.
// ---------------------------------------------------------------------------
interface FakeSource {
  spec: { data?: unknown }
  setData: Mock
}

interface Opened {
  campus: Awaited<ReturnType<typeof createMap>>
  map: InstanceType<typeof fake.FakeMap>
  container: HTMLElement
  status: HTMLElement
  source: (id: string) => FakeSource
  layerPaint: (id: string) => Record<string, unknown> | undefined
  markers: () => string[]
  routeLine: () => number[][] | null
  routeColor: () => string
  click: (id: Id, dx?: number) => void
}

const fake = vi.hoisted(() => {
  const state = { current: null as FakeMap | null, styleLoaded: true }

  class FakeMap {
    options: Record<string, unknown>
    container: HTMLElement
    handlers: Record<string, Array<(e?: unknown) => void>> = {}
    onceHandlers: Record<string, Array<() => void>> = {}
    sources = new Map<string, { spec: { data?: unknown }; setData: ReturnType<typeof vi.fn> }>()
    layers: Array<{ id: string; type: string; source: string; paint?: Record<string, unknown> }> = []
    setPaintProperty = vi.fn()
    setMaxBounds = vi.fn()
    addControl = vi.fn()

    constructor(options: { container: HTMLElement }) {
      this.options = options
      this.container = options.container
      state.current = this
    }
    getContainer() {
      return this.container
    }
    isStyleLoaded() {
      return state.styleLoaded
    }
    on(type: string, cb: (e?: unknown) => void) {
      ;(this.handlers[type] ??= []).push(cb)
    }
    once(type: string, cb: () => void) {
      ;(this.onceHandlers[type] ??= []).push(cb)
    }
    addSource(id: string, spec: { data?: unknown }) {
      this.sources.set(id, { spec, setData: vi.fn() })
    }
    addLayer(layer: { id: string; type: string; source: string; paint?: Record<string, unknown> }) {
      this.layers.push(layer)
    }

    getSource(id: string) {
      return this.sources.get(id)
    }
    /** Test helper: trigger an event, like MapLibre would. */
    fire(type: string, event?: unknown) {
      for (const cb of this.handlers[type] ?? []) cb(event)
      const once = this.onceHandlers[type] ?? []
      this.onceHandlers[type] = []
      for (const cb of once) cb()
    }
  }
  return { FakeMap, state }
})

vi.mock('maplibre-gl', () => ({
  Map: fake.FakeMap,
  NavigationControl: class {},
  AttributionControl: class {},
  addProtocol: vi.fn(),
  setWorkerUrl: vi.fn(),
}))

vi.mock('pmtiles', () => ({
  Protocol: class {
    add = vi.fn()
    tile = vi.fn()
  },
  PMTiles: class {
    getHeader = vi.fn(async () => ({}))
  },
}))

import * as maplibregl from 'maplibre-gl'
import { createMap } from '../services/map'

// ---------------------------------------------------------------------------
// Test graph. At this latitude 0.0004 degrees of longitude is about 34 m.
//
//   A --20-- B --30-- C(entrance) --10-- D          E --5-- F   (E, F separate)
//   A ------------99 (bike only)------- C
// ---------------------------------------------------------------------------
const pos = {
  A: [-119.815, 39.54],
  B: [-119.8146, 39.54],
  C: [-119.8142, 39.54],
  D: [-119.8142, 39.5404],
  E: [-119.81, 39.542],
  F: [-119.81, 39.5422],
} as const

type Id = keyof typeof pos

const nodes = [
  { id: 'A', lon: pos.A[0], lat: pos.A[1], type: 'dead_end' },
  { id: 'B', lon: pos.B[0], lat: pos.B[1], type: 'intersection' },
  {
    id: 'C', lon: pos.C[0], lat: pos.C[1], type: 'building_entrance',
    building: 'Test Hall', building_code: 'TH', entrance_number: 2,
  },
  { id: 'D', lon: pos.D[0], lat: pos.D[1], type: 'dead_end' },
  { id: 'E', lon: pos.E[0], lat: pos.E[1], type: 'dead_end' },
  { id: 'F', lon: pos.F[0], lat: pos.F[1], type: 'dead_end' },
]

function line(id: string, a: Id, b: Id, weight: number) {
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates: [pos[a], pos[b]] },
    properties: { id, start_node: a, end_node: b, weight_m: weight },
  }
}

const walkways = {
  type: 'FeatureCollection',
  features: [line('ab', 'A', 'B', 20), line('bc', 'B', 'C', 30), line('cd', 'C', 'D', 10), line('ef', 'E', 'F', 5)],
}
const bikeways = { type: 'FeatureCollection', features: [line('bike-ac', 'A', 'C', 99)] }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function mockData(opts: { bike?: boolean; walkwaysStatus?: number } = {}) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/walkways.geojson') return json(walkways, opts.walkwaysStatus ?? 200)
      if (url === '/bikeways.geojson') {
        return opts.bike
          ? json(bikeways)
          : new Response('missing', { status: 404, headers: { 'content-type': 'text/plain' } })
      }
      if (url === '/nodes.json') return json({ nodes })
      return new Response('', { status: 404 })
    }),
  )
}

const style = () => ({ version: 8 as const, sources: {}, layers: [] })

/** Creates the map and returns handles for inspecting what was drawn. */
async function open(opts: { bike?: boolean; styleLoaded?: boolean } = {}): Promise<Opened> {
  fake.state.styleLoaded = opts.styleLoaded ?? true
  mockData({ bike: opts.bike })
  const container = document.createElement('div')
  const campus = await createMap(container, style())
  const map = fake.state.current!
  const status = container.firstElementChild as HTMLElement

  const source = (id: string): FakeSource => map.getSource(id) as FakeSource
  const lastData = (id: string) => {
    const calls = source(id).setData.mock.calls
    return calls[calls.length - 1]![0] as {
      type: string
      features?: Array<{ properties: { label: string } }>
      geometry?: { coordinates: number[][] }
    }
  }

  /** The paint spec MapLibre was given for a layer, e.g. its line-color expression. */
  const layerPaint = (id: string) => map.layers.find((l) => l.id === id)?.paint
  return {
    campus,
    map,
    container,
    status,
    source,
    layerPaint,
    markers: () => (lastData('campus-selection').features ?? []).map((f) => f.properties.label),
    routeLine: () => lastData('campus-route').geometry?.coordinates ?? null,
    routeColor: () => {
      const calls = map.setPaintProperty.mock.calls
      return calls[calls.length - 1]![2] as string
    },
    click: (id: Id, dx = 0.00005) => map.fire('click', { lngLat: { lng: pos[id][0] + dx, lat: pos[id][1] } }),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  fake.state.current = null
})
afterEach(() => vi.unstubAllGlobals())

describe('createMap setup', () => {
  it('creates a map in the given container, centered on campus', async () => {
    const m = await open()
    expect(m.map.options).toMatchObject({
      container: m.container,
      center: [-119.81452, 39.5386],
      zoom: 16,
      minZoom: 15,
      maxZoom: 19,
      attributionControl: false,
    })
  })

  it('registers the PMTiles protocol and points the style at the archive', async () => {
    const s = style()
    mockData()
    await createMap(document.createElement('div'), s)
    expect(maplibregl.addProtocol).toHaveBeenCalledWith('pmtiles', expect.any(Function))
    expect(maplibregl.setWorkerUrl).toHaveBeenCalledWith('/maplibre-gl-worker.mjs')
    expect((s.sources as Record<string, unknown>).unr).toEqual({ type: 'vector', url: 'pmtiles:///unr.pmtiles' })
  })

  it('keeps the view within campus and adds the zoom controls', async () => {
    const m = await open()
    expect(m.map.setMaxBounds).toHaveBeenCalledWith([[-119.83, 39.53], [-119.8, 39.56]])
    expect(m.map.addControl).toHaveBeenCalledTimes(2)
    expect(m.map.addControl).toHaveBeenCalledWith(expect.any(maplibregl.NavigationControl), 'top-right')
  })

  it('returns the controller the page uses', async () => {
    const m = await open()
    expect(m.campus.map).toBe(m.map)
    expect(m.campus.showRoute).toBeTypeOf('function')
    expect(m.campus.setOptions).toBeTypeOf('function')
    expect(m.campus.clear).toBeTypeOf('function')
  })

  it('fails when the walking network cannot be loaded', async () => {
    mockData({ walkwaysStatus: 404 })
    await expect(createMap(document.createElement('div'), style())).rejects.toThrow(/walkways\.geojson/)
  })
})

describe('layers', () => {
  it('adds the layers right away when the style is already loaded', async () => {
    const m = await open({ styleLoaded: true })
    expect(m.map.layers.map((l) => l.id)).toEqual([
      'campus-graph-edges',
      'campus-graph-nodes',
      'campus-route',
      'campus-selection',
    ])
  })

  it('waits for the style to load before adding layers', async () => {
    const m = await open({ styleLoaded: false })
    expect(m.map.layers).toEqual([])
    m.map.fire('load')
    expect(m.map.layers).toHaveLength(4)
  })

  it('draws the route above the walkways and the markers above the route', async () => {
    const ids = (await open()).map.layers.map((l) => l.id)
    expect(ids.indexOf('campus-route')).toBeGreaterThan(ids.indexOf('campus-graph-edges'))
    expect(ids.indexOf('campus-selection')).toBeGreaterThan(ids.indexOf('campus-route'))
  })

  it('loads the walkway lines and node dots from the public files', async () => {
    const m = await open()
    expect(m.source('campus-graph-edges').spec.data).toBe('/campus_graph_edges.geojson')
    expect(m.source('campus-graph').spec.data).toBe('/campus_graph_connected.geojson')
  })

  it('colors walkway edges by traffic level, with unknown levels falling back to blue', async () => {
   const m = await open()
   expect(m.layerPaint('campus-graph-edges')).toEqual({
     'line-color': [
       'match',
       ['get', 'traffic_level'],
       'low', '#2ecc71',
       'medium', '#f1c40f',
       'high', '#e74c3c',
       '#1500ff',
     ],
    'line-width': 2,
    })
  })

  it('starts with nothing selected and the status box hidden', async () => {
    const m = await open()
    expect(m.markers()).toEqual([])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })
})

describe('showRoute', () => {
  it('marks both ends and draws the route', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    expect(m.markers()).toEqual(['A', 'B'])
    expect(m.routeLine()).toEqual([pos.A, pos.B, pos.C])
  })

  it('shows the status box with names and distance', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    expect(m.status.style.display).toBe('block')
    // Entrances show building name and entrance number; other nodes show their id.
    expect(m.status.textContent).toContain('A → Test Hall (entrance 2)')
    expect(m.status.textContent).toContain('Walking: 50 m')
  })

  it('draws walking routes in red', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    expect(m.routeColor()).toBe('#ff0000')
  })

  it('draws ADA routes in light blue and labels them ADA', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', true, false)
    expect(m.routeColor()).toBe('#7fd8ff')
    expect(m.status.textContent).toContain('ADA: 50 m')
  })

  it('uses the bike network and orange for bike routes', async () => {
    const m = await open({ bike: true })
    m.campus.showRoute('A', 'C', 'bike', false, false)
    expect(m.routeLine()).toEqual([pos.A, pos.C]) // the direct bike path, not via B
    expect(m.routeColor()).toBe('#ff8c00')
    expect(m.status.textContent).toContain('Bike: 99 m')
  })

  it('draws no line and hides the status for bike when there is no bike network', async () => {
    const m = await open({ bike: false })
    m.campus.showRoute('A', 'C', 'bike', false, false)
    expect(m.markers()).toEqual(['A', 'B'])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })

  it('keeps the markers but draws no line when the points are not connected', async () => {
    const m = await open()
    m.campus.showRoute('A', 'E', 'walking', false, false)
    expect(m.markers()).toEqual(['A', 'B'])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })

  it('hides a status that was showing when the new selection has no route', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    expect(m.status.style.display).toBe('block')

    m.campus.showRoute('A', 'E', 'walking', false, false) // not connected
    expect(m.status.style.display).toBe('none')
    expect(m.routeLine()).toBeNull()
  })

  it('ignores unknown node ids without drawing a new route', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    const drawn = m.source('campus-route').setData.mock.calls.length
    expect(() => m.campus.showRoute('A', 'nope', 'walking', false, false)).not.toThrow()
    expect(m.source('campus-route').setData.mock.calls.length).toBe(drawn)
    expect(m.status.style.display).toBe('none')
  })

  it('draws a route requested before the style finished loading once it loads', async () => {
    const m = await open({ styleLoaded: false })
    expect(() => m.campus.showRoute('A', 'C', 'walking', false, false)).not.toThrow()
    m.map.fire('load')
    expect(m.routeLine()).toEqual([pos.A, pos.B, pos.C])
    expect(m.markers()).toEqual(['A', 'B'])
  })
})

describe('setOptions', () => {
  it('redraws the current route with the new mode', async () => {
    const m = await open({ bike: true })
    m.campus.showRoute('A', 'C', 'walking', false, false)
    m.campus.setOptions('bike', false, false)
    expect(m.routeLine()).toEqual([pos.A, pos.C])
    expect(m.routeColor()).toBe('#ff8c00')
    expect(m.status.textContent).toContain('Bike: 99 m')
  })

  it('switches an existing route to ADA', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    m.campus.setOptions('walking', true, false)
    expect(m.routeColor()).toBe('#7fd8ff')
    expect(m.status.textContent).toContain('ADA: 50 m')
  })

  it('clears the route and status when the new mode has no route (bike without a bike network)', async () => {
    const m = await open({ bike: false })
    m.campus.showRoute('A', 'C', 'walking', false, false)
    expect(m.routeLine()).not.toBeNull()

    m.campus.setOptions('bike', false, false)
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
    expect(m.markers()).toEqual(['A', 'B']) // the selection stays

    m.campus.setOptions('walking', false, false) // switching back brings the route back
    expect(m.routeLine()).toEqual([pos.A, pos.B, pos.C])
    expect(m.status.style.display).toBe('block')
  })

  it('only sets the color when there is no route yet', async () => {
    const m = await open()
    m.campus.setOptions('walking', true, false)
    expect(m.routeColor()).toBe('#7fd8ff')
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })

  it('applies the chosen options to routes picked by clicking', async () => {
    const m = await open()
    m.campus.setOptions('walking', true, false)
    m.click('A')
    m.click('C')
    expect(m.routeColor()).toBe('#7fd8ff')
    expect(m.status.textContent).toContain('ADA: 50 m')
  })
})

describe('clicking the map', () => {
  it('the first click sets the start and shows no route or status yet', async () => {
    const m = await open()
    m.click('A')
    expect(m.markers()).toEqual(['A'])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })

  it('the second click sets the end and draws the route', async () => {
    const m = await open()
    m.click('A')
    m.click('C')
    expect(m.markers()).toEqual(['A', 'B'])
    expect(m.routeLine()).toEqual([pos.A, pos.B, pos.C])
    expect(m.status.textContent).toContain('Walking: 50 m')
  })

  it('a third click starts a new route from that point', async () => {
    const m = await open()
    m.click('A')
    m.click('C')
    m.click('D')
    expect(m.markers()).toEqual(['A'])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
    m.click('C')
    expect(m.routeLine()).toEqual([pos.D, pos.C])
  })

  it('snaps to the nearest node', async () => {
    const m = await open()
    m.click('A', 0.0001) // about 8 m east of A, still closest to A
    m.click('B', -0.0001)
    expect(m.routeLine()).toEqual([pos.A, pos.B])
  })

  it('ignores clicks that are too far from any node, silently', async () => {
    const m = await open()
    const before = m.source('campus-selection').setData.mock.calls.length
    m.map.fire('click', { lngLat: { lng: -119.813, lat: 39.54 } }) // about 100 m from the nearest node
    expect(m.source('campus-selection').setData.mock.calls.length).toBe(before)
    expect(m.status.style.display).toBe('none')
  })

  it('does not break when clicked before the style has loaded', async () => {
    const m = await open({ styleLoaded: false })
    expect(() => m.click('A')).not.toThrow()
    m.map.fire('load')
    expect(m.markers()).toEqual(['A'])
  })
})

describe('clearing', () => {
  it('clear() removes the markers, the route and the status', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    m.campus.clear()
    expect(m.markers()).toEqual([])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })

  it('the Clear button in the status box does the same', async () => {
    const m = await open()
    m.campus.showRoute('A', 'C', 'walking', false, false)
    m.status.querySelector('button')!.click()
    expect(m.markers()).toEqual([])
    expect(m.routeLine()).toBeNull()
    expect(m.status.style.display).toBe('none')
  })

  it('keeps the chosen mode after clearing', async () => {
    const m = await open()
    m.campus.setOptions('walking', true, false)
    m.campus.showRoute('A', 'C', 'walking', true, false)
    m.campus.clear()
    m.click('A')
    m.click('C')
    expect(m.routeColor()).toBe('#7fd8ff')
  })
})
