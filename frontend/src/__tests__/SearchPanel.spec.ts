import { describe, it, expect, beforeEach } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import SearchPanel from '../components/SearchPanel.vue'

describe('SearchPanel', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('prefills From with the current location and leaves To blank', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    expect((wrapper.find('input[aria-label="From"]').element as HTMLInputElement).value).toBe(
      'Current location',
    )
    expect((wrapper.find('input[aria-label="To"]').element as HTMLInputElement).value).toBe('')
  })

  it('filters buildings as the user types', async () => {
    const wrapper = mount(SearchPanel)
    const input = wrapper.find('input[aria-label="To"]')
    await input.setValue('pennington')
    const items = wrapper.findAll('.item')
    expect(items).toHaveLength(1)
    expect(items[0]!.text()).toContain('Pennington')
  })

  it('selecting a building emits a route request with the active filters', async () => {
    const wrapper = mount(SearchPanel)
    await wrapper.findAll('.pill')[2]!.trigger('click') // ADA (selects walking + ada)
    await wrapper.find('input[aria-label="To"]').setValue('crowley')
    await wrapper.find('.item').trigger('mousedown')

    const emitted = wrapper.emitted('route')
    expect(emitted).toBeTruthy()
    expect(emitted![emitted!.length - 1]).toEqual([
      { fromId: null, toId: 'joe-crowley-union', mode: 'walking', ada: true },
    ])
  })

  it('shows recent searches (most recent first, max 5) when the field is empty', async () => {
    const wrapper = mount(SearchPanel)
    const names = ['pennington', 'crowley', 'knowledge', 'davidson', 'ansari', 'lawlor']
    for (const n of names) {
      await wrapper.find('input[aria-label="To"]').setValue(n)
      await wrapper.find('.item').trigger('mousedown')
    }
    await wrapper.find('input[aria-label="To"]').setValue('')
    const items = wrapper.findAll('.item')
    expect(items).toHaveLength(5)
    expect(items[0]!.text()).toContain('Lawlor')
  })

  it('re-submits the route when a filter changes after a destination is chosen', async () => {
    const wrapper = mount(SearchPanel)
    await wrapper.find('input[aria-label="To"]').setValue('crowley')
    await wrapper.find('.item').trigger('mousedown')
    await wrapper.findAll('.pill')[2]!.trigger('click') // ADA on
    expect(wrapper.emitted('route')).toHaveLength(2)
  })

  it('lets the user pick any building as the starting point', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    const from = wrapper.find('input[aria-label="From"]')
    await from.trigger('focus')
    const items = wrapper.findAll('.item')
    expect(items[0]!.text()).toBe('Current location')
    await items[1]!.trigger('mousedown')
    expect((from.element as HTMLInputElement).value).toBe(
      'William Pennington Engineering Building',
    )

    await wrapper.find('input[aria-label="To"]').setValue('crowley')
    await wrapper.find('.item').trigger('mousedown')
    const emitted = wrapper.emitted('route')!
    expect(emitted[emitted.length - 1]).toEqual([
      { fromId: 'pennington-engineering', toId: 'joe-crowley-union', mode: 'walking', ada: false },
    ])
  })

  it('goes back to Current location when From is cleared and left', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    const from = wrapper.find('input[aria-label="From"]')
    await from.setValue('')
    await from.trigger('blur')
    expect((from.element as HTMLInputElement).value).toBe('Current location')
  })

  it('exposes only one pressed filter button at a time', async () => {
    const wrapper = mount(SearchPanel)
    const pills = wrapper.findAll('.pill')
    await pills[1]!.trigger('click')
    expect(pills.map((p) => p.classes('active'))).toEqual([false, true, false])
    await pills[2]!.trigger('click')
    expect(pills.map((p) => p.classes('active'))).toEqual([false, false, true])
  })

  it('filters the From suggestions as the user types', async () => {
    const wrapper = mount(SearchPanel)
    await nextTick()
    const from = wrapper.find('input[aria-label="From"]')
    await from.trigger('focus')
    await from.setValue('lawlor')
    const items = wrapper.findAll('.item')
    expect(items).toHaveLength(1)
    expect(items[0]!.text()).toContain('Lawlor')
  })

  it('closes the dropdown when the To box loses focus', async () => {
    const wrapper = mount(SearchPanel)
    const to = wrapper.find('input[aria-label="To"]')
    await to.trigger('focus')
    await to.setValue('crowley')
    expect(wrapper.find('.dropdown').exists()).toBe(true)
    await to.trigger('blur')
    expect(wrapper.find('.dropdown').exists()).toBe(false)
  })

  it('reopens the To list when the box is clicked again after choosing a destination', async () => {
    const wrapper = mount(SearchPanel)
    const to = wrapper.find('input[aria-label="To"]')
    await to.setValue('crowley')
    await wrapper.find('.item').trigger('mousedown')
    expect(wrapper.find('.dropdown').exists()).toBe(false)

    await to.trigger('click')
    expect(wrapper.findAll('.item').length).toBeGreaterThan(1)
    await wrapper.findAll('.item')[2]!.trigger('mousedown')
    const emitted = wrapper.emitted('route')!
    expect(emitted[emitted.length - 1]![0]).toMatchObject({ toId: 'knowledge-center' })
  })
})
