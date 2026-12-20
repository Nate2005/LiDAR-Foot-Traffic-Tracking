import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import {
  useRouteSearch,
  CURRENT_LOCATION,
  CURRENT_LOCATION_OPTION,
  MAX_RECENT,
  STORAGE_KEY,
} from '../composables/useRouteSearch'
import { buildings } from '../data/buildings'
import type { RouteRequest } from '../types/route'

function setup() {
  const onRoute = vi.fn<(request: RouteRequest) => void>()
  const search = useRouteSearch(onRoute)
  return { onRoute, ...search }
}

const pennington = buildings.find((b) => b.id === 'pennington-engineering')!
const crowley = buildings.find((b) => b.id === 'joe-crowley-union')!
const knowledge = buildings.find((b) => b.id === 'knowledge-center')!

describe('useRouteSearch', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('initial state / init', () => {
    it('starts empty with walking, ADA off, avoidStreets off and no active field', () => {
      const s = setup()
      expect(s.fromText.value).toBe('')
      expect(s.toText.value).toBe('')
      expect(s.mode.value).toBe('walking')
      expect(s.ada.value).toBe(false)
      expect(s.avoidStreets.value).toBe(false)
      expect(s.activeField.value).toBeNull()
      expect(s.recentSearches.value).toEqual([])
    })

    it('init sets From to the current location and loads recents', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([crowley.id]))
      const s = setup()
      s.init()
      expect(s.fromText.value).toBe(CURRENT_LOCATION)
      expect(s.selectedFrom.value).toBeNull()
      expect(s.recentSearches.value).toEqual([crowley])
    })

    it('prefillCurrentLocation resets a previously chosen From building', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      expect(s.selectedFrom.value).toEqual(pennington)
      s.prefillCurrentLocation()
      expect(s.selectedFrom.value).toBeNull()
      expect(s.fromText.value).toBe(CURRENT_LOCATION)
    })
  })

  describe('recent searches storage', () => {
    it('loads saved ids in order and ignores unknown ids', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([crowley.id, 'not-a-building', pennington.id]))
      const s = setup()
      s.loadRecentSearches()
      expect(s.recentSearches.value).toEqual([crowley, pennington])
    })

    it('caps loaded recents at MAX_RECENT', () => {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(buildings.map((b) => b.id)))
      const s = setup()
      s.loadRecentSearches()
      expect(s.recentSearches.value).toHaveLength(MAX_RECENT)
    })

    it('treats corrupt JSON as no recents', () => {
      localStorage.setItem(STORAGE_KEY, '{not json')
      const s = setup()
      s.loadRecentSearches()
      expect(s.recentSearches.value).toEqual([])
    })

    it('treats a missing key as no recents', () => {
      const s = setup()
      s.loadRecentSearches()
      expect(s.recentSearches.value).toEqual([])
    })

    it('saves the newest first and persists ids to localStorage', () => {
      const s = setup()
      s.saveRecentSearch(pennington)
      s.saveRecentSearch(crowley)
      expect(s.recentSearches.value).toEqual([crowley, pennington])
      expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual([crowley.id, pennington.id])
    })

    it('moves a repeated search to the front without duplicating it', () => {
      const s = setup()
      s.saveRecentSearch(pennington)
      s.saveRecentSearch(crowley)
      s.saveRecentSearch(pennington)
      expect(s.recentSearches.value).toEqual([pennington, crowley])
    })

    it('keeps at most MAX_RECENT entries', () => {
      const s = setup()
      for (const b of buildings.slice(0, MAX_RECENT + 2)) s.saveRecentSearch(b)
      expect(s.recentSearches.value).toHaveLength(MAX_RECENT)
      expect(s.recentSearches.value[0]).toEqual(buildings[MAX_RECENT + 1])
    })

    it('still updates in-memory recents when localStorage throws', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('quota')
      })
      const s = setup()
      expect(() => s.saveRecentSearch(crowley)).not.toThrow()
      expect(s.recentSearches.value).toEqual([crowley])
    })
  })

  describe('suggestions', () => {
    it('shows recents for an empty To box', () => {
      const s = setup()
      s.saveRecentSearch(crowley)
      s.onFocus('to')
      expect(s.suggestions.value).toEqual([crowley])
    })

    it('filters buildings by the To text, case-insensitively', () => {
      const s = setup()
      s.onFocus('to')
      s.toText.value = 'PENNINGTON'
      expect(s.suggestions.value).toEqual([pennington])
    })

    it('shows nothing for an empty To box when there are no recents', () => {
      const s = setup()
      s.onFocus('to')
      expect(s.suggestions.value).toEqual([])
    })

    it('filters To by the chosen destination name once one is selected', () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onFocus('to')
      // The box still holds the chosen name, so only that building matches.
      expect(s.suggestions.value).toEqual([crowley])
    })

    it('filters From by the chosen building name once one is selected', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      s.onFocus('from')
      expect(s.suggestions.value).toEqual([pennington])
    })

    it('shows the full From list again after the box is cleared', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      s.onFocus('from')
      s.onInput('from')
      s.fromText.value = ''
      expect(s.suggestions.value).toEqual([CURRENT_LOCATION_OPTION, ...buildings])
    })

    it('trims whitespace in the To query', () => {
      const s = setup()
      s.onFocus('to')
      s.toText.value = '  crowley  '
      expect(s.suggestions.value).toEqual([crowley])
    })

    it('returns nothing when no building matches', () => {
      const s = setup()
      s.onFocus('to')
      s.toText.value = 'zzzz'
      expect(s.suggestions.value).toEqual([])
    })

    it('lists current location first, then every building, when From is untouched', () => {
      const s = setup()
      s.init()
      s.onFocus('from')
      expect(s.suggestions.value).toEqual([CURRENT_LOCATION_OPTION, ...buildings])
    })

    it('lists everything when From is empty', () => {
      const s = setup()
      s.onFocus('from')
      expect(s.suggestions.value).toEqual([CURRENT_LOCATION_OPTION, ...buildings])
    })

    it('filters From by what the user types and drops the current-location entry', () => {
      const s = setup()
      s.init()
      s.onFocus('from')
      s.fromText.value = 'knowledge'
      expect(s.suggestions.value).toEqual([knowledge])
    })
  })

  describe('focus, input and blur', () => {
    it('onFocus sets the active field', () => {
      const s = setup()
      s.onFocus('from')
      expect(s.activeField.value).toBe('from')
      s.onFocus('to')
      expect(s.activeField.value).toBe('to')
    })

    it('typing in From forgets the chosen From building', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      s.onInput('from')
      expect(s.selectedFrom.value).toBeNull()
      expect(s.activeField.value).toBe('from')
    })

    it('typing in To forgets the chosen destination', () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onInput('to')
      expect(s.selected.value).toBeNull()
      expect(s.activeField.value).toBe('to')
    })

    it('blur closes the dropdown and keeps a chosen From building', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      s.onFocus('from')
      s.onBlur()
      expect(s.activeField.value).toBeNull()
      expect(s.fromText.value).toBe(pennington.name)
      expect(s.selectedFrom.value).toEqual(pennington)
    })

    it('blur with typed From text that was never chosen goes back to the current location', () => {
      const s = setup()
      s.onFocus('from')
      s.fromText.value = 'Penn'
      s.onInput('from')
      s.onBlur()
      expect(s.activeField.value).toBeNull()
      expect(s.fromText.value).toBe(CURRENT_LOCATION)
      expect(s.selectedFrom.value).toBeNull()
    })

    it('blur with an empty From restores the current location', () => {
      const s = setup()
      s.onFocus('from')
      s.fromText.value = '   '
      s.onBlur()
      expect(s.fromText.value).toBe(CURRENT_LOCATION)
      expect(s.selectedFrom.value).toBeNull()
    })
  })

  describe('selecting buildings and routing', () => {
    it('selectBuilding fills To, closes the dropdown, saves a recent and emits a route', () => {
      const s = setup()
      s.init()
      s.onFocus('to')
      s.selectBuilding(crowley)
      expect(s.toText.value).toBe(crowley.name)
      expect(s.selected.value).toEqual(crowley)
      expect(s.activeField.value).toBeNull()
      expect(s.recentSearches.value[0]).toEqual(crowley)
      expect(s.onRoute).toHaveBeenCalledTimes(1)
      expect(s.onRoute).toHaveBeenCalledWith({
        fromId: null,
        toId: crowley.id,
        mode: 'walking',
        ada: false,
        avoidStreets: false,
      })
    })

    it('chooseOption on To behaves like selectBuilding', () => {
      const s = setup()
      s.onFocus('to')
      s.chooseOption(pennington)
      expect(s.selected.value).toEqual(pennington)
      expect(s.onRoute).toHaveBeenCalledWith(expect.objectContaining({ toId: pennington.id }))
    })

    it('chooseOption on From picks a building and closes the dropdown', () => {
      const s = setup()
      s.init()
      s.onFocus('from')
      s.chooseOption(pennington)
      expect(s.selectedFrom.value).toEqual(pennington)
      expect(s.fromText.value).toBe(pennington.name)
      expect(s.activeField.value).toBeNull()
    })

    it('does not emit a route from a From choice until a destination exists', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      expect(s.onRoute).not.toHaveBeenCalled()
    })

    it('sends the From building id once a destination is chosen', () => {
      const s = setup()
      s.onFocus('from')
      s.chooseOption(pennington)
      s.selectBuilding(crowley)
      expect(s.onRoute).toHaveBeenLastCalledWith({
        fromId: pennington.id,
        toId: crowley.id,
        mode: 'walking',
        ada: false,
        avoidStreets: false,
      })
    })

    it('re-emits the route when From changes after a destination was chosen', () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onRoute.mockClear()
      s.onFocus('from')
      s.chooseOption(pennington)
      expect(s.onRoute).toHaveBeenCalledTimes(1)
      expect(s.onRoute).toHaveBeenCalledWith(expect.objectContaining({ fromId: pennington.id }))
    })

    it('picking Current location in From goes back to fromId null', () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onFocus('from')
      s.chooseOption(pennington)
      s.onFocus('from')
      s.chooseOption(CURRENT_LOCATION_OPTION)
      expect(s.selectedFrom.value).toBeNull()
      expect(s.fromText.value).toBe(CURRENT_LOCATION)
      expect(s.activeField.value).toBeNull()
      expect(s.onRoute).toHaveBeenLastCalledWith(expect.objectContaining({ fromId: null }))
    })

    it('submitRoute does nothing without a destination', () => {
      const s = setup()
      s.submitRoute()
      expect(s.onRoute).not.toHaveBeenCalled()
    })

    it('submitRoute emits the current filters', () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.mode.value = 'bike'
      s.avoidStreets.value = true
      s.submitRoute()
      expect(s.onRoute).toHaveBeenLastCalledWith({
        fromId: null,
        toId: crowley.id,
        mode: 'bike',
        ada: false,
        avoidStreets: true,
      })
    })
  })

  describe('filter changes', () => {
    it('re-emits the route when the mode changes after a destination was chosen', async () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onRoute.mockClear()
      s.mode.value = 'bike'
      await nextTick()
      expect(s.onRoute).toHaveBeenCalledWith(expect.objectContaining({ mode: 'bike' }))
    })

    it('re-emits the route when ADA changes after a destination was chosen', async () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onRoute.mockClear()
      s.ada.value = true
      await nextTick()
      expect(s.onRoute).toHaveBeenCalledWith(expect.objectContaining({ ada: true }))
    })

    it('re-emits the route when avoidStreets changes after a destination was chosen', async () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.onRoute.mockClear()
      s.avoidStreets.value = true
      await nextTick()
      expect(s.onRoute).toHaveBeenCalledWith(expect.objectContaining({ avoidStreets: true }))
    })

    it('does not emit when filters change before any destination is chosen', async () => {
      const s = setup()
      s.mode.value = 'bike'
      s.ada.value = true
      s.avoidStreets.value = true
      await nextTick()
      expect(s.onRoute).not.toHaveBeenCalled()
    })

    it('calls onOptions when the mode changes, even before a destination is chosen', async () => {
      const onRoute = vi.fn()
      const onOptions = vi.fn()
      const s = useRouteSearch(onRoute, onOptions)
      s.mode.value = 'bike'
      await nextTick()
      expect(onOptions).toHaveBeenCalledWith({ mode: 'bike', ada: false, avoidStreets: false })
      expect(onRoute).not.toHaveBeenCalled()
    })

    it('calls onOptions when ADA changes', async () => {
      const onOptions = vi.fn()
      const s = useRouteSearch(vi.fn(), onOptions)
      s.ada.value = true
      await nextTick()
      expect(onOptions).toHaveBeenCalledWith({ mode: 'walking', ada: true, avoidStreets: false })
    })

    it('calls onOptions when avoidStreets changes', async () => {
      const onOptions = vi.fn()
      const s = useRouteSearch(vi.fn(), onOptions)
      s.avoidStreets.value = true
      await nextTick()
      expect(onOptions).toHaveBeenCalledWith({ mode: 'walking', ada: false, avoidStreets: true })
    })

    it('works without an onOptions callback', async () => {
      const s = setup()
      s.mode.value = 'bike'
      s.avoidStreets.value = true
      await nextTick()
      expect(s.mode.value).toBe('bike')
      expect(s.avoidStreets.value).toBe(true)
    })

    it('emits once when mode and ADA change together', async () => {
      const s = setup()
      s.selectBuilding(crowley)
      s.mode.value = 'bike'
      await nextTick()
      s.onRoute.mockClear()
      s.mode.value = 'walking'
      s.ada.value = true
      await nextTick()
      expect(s.onRoute).toHaveBeenCalledTimes(1)
    })
  })
})