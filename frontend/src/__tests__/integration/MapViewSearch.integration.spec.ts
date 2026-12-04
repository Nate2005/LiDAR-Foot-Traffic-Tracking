import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'

// The map itself needs WebGL, so replace only the map service.
const fakeMap = { on: vi.fn() }
vi.mock('../../services/map', () => ({
  createMap: vi.fn(async () => fakeMap),
}))

import MapView from '../../views/MapView.vue'
import { createMap } from '../../services/map'

describe('MapView + SearchPanel (integration)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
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

  it('creates the map once on mount and listens for it to load', async () => {
    mount(MapView)
    await flushPromises()
    expect(createMap).toHaveBeenCalledTimes(1)
    expect(vi.mocked(createMap).mock.calls[0]![0]).toBe('map')
    expect(fakeMap.on).toHaveBeenCalledWith('load', expect.any(Function))
  })

  it('receives route requests from the search panel', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const wrapper = mount(MapView)
    await flushPromises()

    const to = wrapper.find('input[aria-label="To"]')
    await to.setValue('lawlor')
    await wrapper.find('.item').trigger('mousedown')

    expect(log).toHaveBeenCalledWith('Route requested', {
      fromId: null,
      toId: 'lawlor-events-center',
      mode: 'walking',
      ada: false,
    })
  })

  it('logs when the map reports it has loaded', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    mount(MapView)
    await flushPromises()
    const onLoad = fakeMap.on.mock.calls.find((c) => c[0] === 'load')![1] as () => void
    onLoad()
    expect(log).toHaveBeenCalledWith('Map loaded')
  })
})
