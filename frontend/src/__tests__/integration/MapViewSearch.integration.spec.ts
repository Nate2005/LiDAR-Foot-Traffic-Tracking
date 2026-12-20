import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

// The real map needs WebGL, so replace only the map service with a fake
// that has the same shape as CampusMap: { map, showRoute, setOptions, clear }.
const fakeCampus = {
  map: { remove: vi.fn() },
  showRoute: vi.fn(),
  setOptions: vi.fn(),
  clear: vi.fn(),
}
vi.mock('../../services/map', () => ({
  createMap: vi.fn(),
}))

import MapView from '../../views/MapView.vue'
import { createMap } from '../../services/map'

/** Picks a building in the From or To box the way a user would. */
async function choose(wrapper: ReturnType<typeof mount>, label: 'From' | 'To', query: string) {
  const input = wrapper.find(`input[aria-label="${label}"]`)
  await input.trigger('focus')
  await input.setValue(query)
  await wrapper.find('.item').trigger('mousedown')
}

describe('MapView + SearchPanel (integration)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(createMap).mockImplementation(async (container: HTMLElement) => { const el = document.createElement("div"); el.className = "attribution"; el.textContent = "© OpenStreetMap contributors"; container.appendChild(el); return fakeCampus as never; })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders the search panel, the map container and the attribution', async () => {
    const wrapper = mount(MapView)
    await flushPromises()
    expect(wrapper.find('.search-overlay').exists()).toBe(true)
    expect(wrapper.find('#map').exists()).toBe(true)
    expect(wrapper.find('.attribution').text()).toContain('OpenStreetMap')
  })

  it('creates the map once on mount, using the container element', async () => {
    const wrapper = mount(MapView)
    await flushPromises()
    expect(createMap).toHaveBeenCalledTimes(1)
    const container = vi.mocked(createMap).mock.calls[0]![0]
    expect(container).toBeInstanceOf(HTMLElement)
    expect(container).toBe(wrapper.find('#map').element)
  })

  it('passes a copy of the style to createMap, not the shared original', async () => {
    mount(MapView)
    await flushPromises()
    mount(MapView)
    await flushPromises()
    const [first, second] = vi.mocked(createMap).mock.calls
    expect(first![1]).not.toBe(second![1])
  })

  it('draws a route when both a From building and a destination are chosen', async () => {
    const wrapper = mount(MapView)
    await flushPromises()

    await choose(wrapper, 'From', 'pennington')
    await choose(wrapper, 'To', 'lawlor')

    // NOTE: these are building ids from buildings.ts. Once buildings are mapped
    // to graph node ids, update the expected values here.
    expect(fakeCampus.showRoute).toHaveBeenLastCalledWith(
      'pennington-engineering',
      'lawlor-events-center',
      'walking',
      false,
      false,
    )
  })

  it('does not draw a route when the start is the current location (not supported yet)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const wrapper = mount(MapView)
    await flushPromises()

    await choose(wrapper, 'To', 'lawlor')

    expect(fakeCampus.showRoute).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledWith('Current location routing not implemented')
  })

  it('forwards mode and ADA changes to the map, even before a destination is chosen', async () => {
    const wrapper = mount(MapView)
    await flushPromises()
    const pills = wrapper.findAll('.pill')

    await pills[2]!.trigger('click') // ADA
    expect(fakeCampus.setOptions).toHaveBeenLastCalledWith('walking', true, false)

    await pills[1]!.trigger('click') // bike
    expect(fakeCampus.setOptions).toHaveBeenLastCalledWith('bike', false, false)

    await pills[0]!.trigger('click') // walking
    expect(fakeCampus.setOptions).toHaveBeenLastCalledWith('walking', false, false)
  })

  it('redraws with the new options when a filter changes after a route was drawn', async () => {
    const wrapper = mount(MapView)
    await flushPromises()
    await choose(wrapper, 'From', 'pennington')
    await choose(wrapper, 'To', 'lawlor')
    fakeCampus.showRoute.mockClear()

    await wrapper.findAll('.pill')[2]!.trigger('click') // ADA

    expect(fakeCampus.showRoute).toHaveBeenLastCalledWith(
      'pennington-engineering',
      'lawlor-events-center',
      'walking',
      true,
      false,
    )
  })

  it('ignores route requests that arrive before the map has finished loading', async () => {
    let finishLoading!: (value: unknown) => void
    vi.mocked(createMap).mockReturnValue(
      new Promise((resolve) => {
        finishLoading = resolve
      }) as never,
    )
    const wrapper = mount(MapView)

    await choose(wrapper, 'From', 'pennington')
    await choose(wrapper, 'To', 'lawlor')
    expect(fakeCampus.showRoute).not.toHaveBeenCalled()

    finishLoading(fakeCampus)
    await flushPromises()
  })

  it('logs the error and keeps the page up when the map fails to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failure = new Error('walkways missing')
    vi.mocked(createMap).mockRejectedValue(failure)

    const wrapper = mount(MapView)
    await flushPromises()

    expect(error).toHaveBeenCalledWith('createMap failed:', failure)
    expect(wrapper.find('.search-overlay').exists()).toBe(true)
  })

  it('removes the map when the page is unmounted', async () => {
    const wrapper = mount(MapView)
    await flushPromises()
    wrapper.unmount()
    expect(fakeCampus.map.remove).toHaveBeenCalledTimes(1)
  })
})