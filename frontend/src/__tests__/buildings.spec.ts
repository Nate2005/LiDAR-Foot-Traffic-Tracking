import { describe, it, expect } from 'vitest'
import { buildings } from '../data/buildings'

describe('buildings data', () => {
  it('has at least one building', () => {
    expect(buildings.length).toBeGreaterThan(0)
  })

  it('gives every building a non-empty id and name', () => {
    for (const b of buildings) {
      expect(b.id.trim()).not.toBe('')
      expect(b.name.trim()).not.toBe('')
    }
  })

  it('uses unique ids', () => {
    const ids = buildings.map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('uses unique names', () => {
    const names = buildings.map((b) => b.name.toLowerCase())
    expect(new Set(names).size).toBe(names.length)
  })

  it('uses url-safe lowercase ids', () => {
    for (const b of buildings) {
      expect(b.id).toMatch(/^[a-z0-9-]+$/)
    }
  })

  it('includes the engineering building and student union', () => {
    const ids = buildings.map((b) => b.id)
    expect(ids).toContain('pennington-engineering')
    expect(ids).toContain('joe-crowley-union')
  })
})
