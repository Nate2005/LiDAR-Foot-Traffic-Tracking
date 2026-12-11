import { describe, it, expect } from 'vitest'
import { loadRouter, type WalkwaysGeoJSON } from '../services/router'

/**
 * Small test graph (distances in meters):
 *
 *   A --10-- B --10-- C
 *   |                 |
 *   +--------50-------+      (A-C is a long direct walkway)
 *   C --5-- D                (D is a dead end)
 *   E                        (E is connected only to F, not to A-D)
 *   E --3-- F
 */
function walkway(
  id: string,
  start: string,
  end: string,
  weight: number,
  coords: [number, number][],
  accessible?: boolean,
) {
  return {
    type: 'Feature' as const,
    geometry: { type: 'LineString' as const, coordinates: coords },
    properties: { id, start_node: start, end_node: end, weight_m: weight, ...(accessible === undefined ? {} : { accessible }) },
  }
}

const data: WalkwaysGeoJSON = {
  type: 'FeatureCollection',
  features: [
    walkway('ab', 'A', 'B', 10, [[0, 0], [1, 0]]),
    walkway('bc', 'B', 'C', 10, [[1, 0], [2, 0]]),
    walkway('ac', 'A', 'C', 50, [[0, 0], [0, 1], [2, 1], [2, 0]]),
    walkway('cd', 'C', 'D', 5, [[2, 0], [3, 0]]),
    walkway('ef', 'E', 'F', 3, [[9, 9], [9, 10]]),
  ],
}

describe('CampusRouter', () => {
  const router = loadRouter(data)

  it('loads every walkway and node', () => {
    expect(router.walkwayCount).toBe(5)
    expect([...router.nodeIds].sort()).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
  })

  it('finds the shortest path, not the one with the fewest walkways', () => {
    const r = router.route('A', 'C')!
    expect(r.nodes).toEqual(['A', 'B', 'C'])
    expect(r.walkways).toEqual(['ab', 'bc'])
    expect(r.distance).toBe(20) // not the direct 50 m walkway
  })

  it('works in both directions', () => {
    const r = router.route('D', 'A')!
    expect(r.nodes).toEqual(['D', 'C', 'B', 'A'])
    expect(r.distance).toBe(25)
  })

  it('draws geometry in travel order, without repeating the shared points', () => {
    expect(router.route('A', 'C')!.geometry.coordinates).toEqual([[0, 0], [1, 0], [2, 0]])
  })

  it('reverses a walkway geometry when travelling end to start', () => {
    expect(router.route('D', 'B')!.geometry.coordinates).toEqual([[3, 0], [2, 0], [1, 0]])
  })

  it('returns a zero-length route when start and end are the same', () => {
    expect(router.route('B', 'B')).toEqual({
      nodes: ['B'], walkways: [], distance: 0, geometry: { type: 'LineString', coordinates: [] },
    })
  })

  it('returns null for unknown nodes', () => {
    expect(router.route('A', 'nope')).toBeNull()
    expect(router.route('nope', 'A')).toBeNull()
  })

  it('returns null when nodes are in disconnected parts of the graph', () => {
    expect(router.route('A', 'E')).toBeNull()
  })

  it('treats a missing accessible flag as accessible', () => {
    expect(router.route('A', 'C', { accessibleOnly: true })!.distance).toBe(20)
  })

  describe('accessibleOnly', () => {
    const blocked = loadRouter({
      ...data,
      features: data.features.map((f) =>
        f.properties.id === 'bc' ? { ...f, properties: { ...f.properties, accessible: false } } : f,
      ),
    })

    it('still allows the normal route through an inaccessible walkway', () => {
      expect(blocked.route('A', 'C')!.walkways).toEqual(['ab', 'bc'])
    })

    it('detours around an inaccessible walkway when a longer accessible one exists', () => {
      const r = blocked.route('A', 'C', { accessibleOnly: true })!
      expect(r.walkways).toEqual(['ac'])
      expect(r.distance).toBe(50)
    })

    it('returns null when the only way is inaccessible', () => {
      const none = loadRouter({
        ...data,
        features: data.features.map((f) =>
          f.properties.id === 'cd' ? { ...f, properties: { ...f.properties, accessible: false } } : f,
        ),
      })
      expect(none.route('A', 'D')).not.toBeNull()
      expect(none.route('A', 'D', { accessibleOnly: true })).toBeNull()
    })
  })
})
