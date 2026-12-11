import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import small from '../fixtures/campus-api-small.json'

const fakeCampus = {
  map: { remove: vi.fn() },
  showRoute: vi.fn(),
  setOptions: vi.fn(),
  clear: vi.fn(),
  showMessage: vi.fn(),
}
vi.mock('../../services/map', () => ({ createMap: vi.fn() }))

import MapView from '../../views/MapView.vue'
import { createMap } from '../../services/map'
import { useCampusData } from '../../composables/useCampusData'

const api = small as unknown as Record<'buildings' | 'intersections' | 'pathways', unknown[]>

function mockApi(ok = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (!ok) return new Response('down', { status: 503 })
      const key = url.split('/').pop() as keyof typeof api
      return new Response(JSON.stringify(api[key]), { status: 200 })
    }),
  )
}

async function choose(wrapper: ReturnType<typeof mount>, label: 'From' | 'To', query: string) {
  const input = wrapper.find(`input[aria-label="${label}"]`)
  await input.trigger('focus')
  await input.setValue(query)
  await wrapper.find('.item').trigger('mousedown')
}

describe('route search backed by the API (integration)', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    useCampusData().reset()
    vi.mocked(createMap).mockResolvedValue(fakeCampus as never)
  })

  it('hands the API data to the map and routes between graph node ids', async () => {
    mockApi()
    const wrapper = mount(MapView)
    await flushPromises()

    const data = vi.mocked(createMap).mock.calls[0]![2]
    expect(data?.nodes.length).toBe(39)

    await choose(wrapper, 'From', 'pennington engineering')
    await choose(wrapper, 'To', 'davidson')

    const [from, to, mode, ada] = fakeCampus.showRoute.mock.calls.at(-1)!
    expect(from).toMatch(/^node-/)
    expect(to).toMatch(/^node-/)
    expect(from).not.toBe(to)
    expect([mode, ada]).toEqual(['walking', false])
  })

  it('finds buildings by their code', async () => {
    mockApi()
    const wrapper = mount(MapView)
    await flushPromises()
    const input = wrapper.find('input[aria-label="To"]')
    await input.trigger('focus')
    await input.setValue('dmsc')
    expect(wrapper.find('.item').text()).toContain('Davidson')
  })

  it('shows the buildings from the database, not the static list', async () => {
    mockApi()
    const wrapper = mount(MapView)
    await flushPromises()
    const input = wrapper.find('input[aria-label="From"]')
    await input.trigger('focus')
    await input.setValue('')
    expect(wrapper.findAll('.item').length).toBe(useCampusData().buildings.value.length + 1)
  })

  it('falls back to the static list and plain ids when the API is down', async () => {
    mockApi(false)
    const wrapper = mount(MapView)
    await flushPromises()
    expect(vi.mocked(createMap).mock.calls[0]![2]).toBeNull()

    await choose(wrapper, 'From', 'pennington')
    await choose(wrapper, 'To', 'lawlor')
    expect(fakeCampus.showRoute).toHaveBeenLastCalledWith(
      'pennington-engineering',
      'lawlor-events-center',
      'walking',
      false,
    )
  })

  it('routes from the device location to the nearest node', async () => {
    mockApi()
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { longitude: -119.8135, latitude: 39.5395 } } as GeolocationPosition),
    )
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })
    const wrapper = mount(MapView)
    await flushPromises()
    await choose(wrapper, 'To', 'davidson')
    expect(getCurrentPosition).toHaveBeenCalled()
    const [from] = fakeCampus.showRoute.mock.calls.at(-1)!
    expect(from).toMatch(/^node-/)
  })

  it('tells the user when the device location is off campus', async () => {
    mockApi()
    const getCurrentPosition = vi.fn((ok: PositionCallback) =>
      ok({ coords: { longitude: -122.4, latitude: 37.8 } } as GeolocationPosition),
    )
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } })
    const wrapper = mount(MapView)
    await flushPromises()
    await choose(wrapper, 'To', 'davidson')
    expect(fakeCampus.showRoute).not.toHaveBeenCalled()
    expect(fakeCampus.showMessage).toHaveBeenCalledWith(expect.stringContaining('not seem to be on campus'))
  })
})
