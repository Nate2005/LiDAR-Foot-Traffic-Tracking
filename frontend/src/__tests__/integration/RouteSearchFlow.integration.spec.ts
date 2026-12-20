import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import SearchPanel from '../../components/SearchPanel.vue'
import type { RouteRequest } from '../../types/route'

/**
 * Integration tests: the real SearchPanel, RouteFilterBar, composables,
 * building data and localStorage working together, driven like a user would.
 * Only the browser (jsdom) is simulated.
 */

function lastRoute(wrapper: ReturnType<typeof mount>): RouteRequest {
  const events = wrapper.emitted('route')!
  return events[events.length - 1]![0] as RouteRequest
}

async function chooseTo(wrapper: ReturnType<typeof mount>, query: string) {
  const to = wrapper.find('input[aria-label="To"]')
  await to.trigger('focus')
  await to.setValue(query)
  await wrapper.find('.item').trigger('mousedown')
}

describe('route search flow (integration)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('plans a default walking route from the current location to a searched building', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()

    await chooseTo(wrapper, 'union')

    expect(lastRoute(wrapper)).toEqual({
      fromId: null,
      toId: 'joe-crowley-union',
      mode: 'walking',
      ada: false,
      avoidStreets: false,
    })
    expect((wrapper.find('input[aria-label="To"]').element as HTMLInputElement).value).toBe(
      'Joe Crowley Student Union',
    )
  })

  it('plans a route between two chosen buildings', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()

    const from = wrapper.find('input[aria-label="From"]')
    await from.trigger('focus')
    await from.setValue('lawlor')
    await wrapper.find('.item').trigger('mousedown')
    await chooseTo(wrapper, 'knowledge')

    expect(lastRoute(wrapper)).toEqual({
      fromId: 'lawlor-events-center',
      toId: 'knowledge-center',
      mode: 'walking',
      ada: false,
      avoidStreets: false,
    })
  })

  it('re-plans the route when the user switches between filters', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    await chooseTo(wrapper, 'pennington')
    const pills = wrapper.findAll('.pill')

    await pills[1]!.trigger('click') // bike
    expect(lastRoute(wrapper)).toMatchObject({ mode: 'bike', ada: false, avoidStreets: false })

    await pills[3]!.trigger('click') // avoidStreets on while biking
    expect(lastRoute(wrapper)).toMatchObject({ mode: 'bike', ada: false, avoidStreets: true })
    expect(pills.map((p) => p.classes('active'))).toEqual([false, true, false, true])

    await pills[2]!.trigger('click') // ADA (keeps avoidStreets on)
    expect(lastRoute(wrapper)).toMatchObject({ mode: 'walking', ada: true, avoidStreets: true })
    expect(pills.map((p) => p.classes('active'))).toEqual([false, false, true, true])

    await pills[0]!.trigger('click') // walking again (keeps avoidStreets on)
    expect(lastRoute(wrapper)).toMatchObject({ mode: 'walking', ada: false, avoidStreets: true })
    expect(pills.map((p) => p.classes('active'))).toEqual([true, false, false, true])

    await pills[3]!.trigger('click') // avoidStreets off
    expect(lastRoute(wrapper)).toMatchObject({ mode: 'walking', ada: false, avoidStreets: false })
    expect(pills.map((p) => p.classes('active'))).toEqual([true, false, false, false])
  })

  it('changes the destination after one was already chosen', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    await chooseTo(wrapper, 'crowley')
    expect(lastRoute(wrapper).toId).toBe('joe-crowley-union')

    // Typing a new search replaces the old choice and reopens the list.
    const to = wrapper.find('input[aria-label="To"]')
    await to.setValue('lawlor')
    const items = wrapper.findAll('.item')
    expect(items).toHaveLength(1)
    await items[0]!.trigger('mousedown')

    expect(lastRoute(wrapper).toId).toBe('lawlor-events-center')
  })

  it('remembers recent destinations in localStorage across panel instances', async () => {
    const first = mount(SearchPanel)
    await nextTick()
    await chooseTo(first, 'pennington')
    await chooseTo(first, 'lawlor')
    first.unmount()

    expect(JSON.parse(localStorage.getItem('recentSearches')!)).toEqual([
      'lawlor-events-center',
      'pennington-engineering',
    ])

    const second = mount(SearchPanel)
    await flushPromises()
    const to = second.find('input[aria-label="To"]')
    await to.trigger('focus')
    const names = second.findAll('.item').map((i) => i.text())
    expect(names).toEqual(['Lawlor Events Center', 'William Pennington Engineering Building'])
  })

  it('falls back to the default start when From is cleared, then still routes', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    const from = wrapper.find('input[aria-label="From"]')
    await from.trigger('focus')
    await from.setValue('')
    await from.trigger('blur')
    expect((from.element as HTMLInputElement).value).toBe('Current location')

    await chooseTo(wrapper, 'mackay')
    expect(lastRoute(wrapper)).toMatchObject({ fromId: null, toId: 'mackay-stadium' })
  })

  it('shows nothing and sends no route when the search has no match', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    const to = wrapper.find('input[aria-label="To"]')
    await to.trigger('focus')
    await to.setValue('zzzz-not-a-building')

    expect(wrapper.find('.dropdown').exists()).toBe(false)
    expect(wrapper.emitted('route')).toBeUndefined()
  })

  it('keeps working when localStorage is unavailable', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('storage disabled')
    })
    const wrapper = mount(SearchPanel)
    await nextTick()
    await chooseTo(wrapper, 'ansari')
    expect(lastRoute(wrapper).toId).toBe('ansari-business')
  })
})