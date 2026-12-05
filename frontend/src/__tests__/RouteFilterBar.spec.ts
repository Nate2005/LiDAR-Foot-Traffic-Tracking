import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import RouteFilterBar from '../components/RouteFilterBar.vue'

function buttons(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('button')
}

describe('RouteFilterBar', () => {
  it('defaults to walking with ADA off', () => {
    const wrapper = mount(RouteFilterBar)
    const [walking, bike, ada] = buttons(wrapper)
    expect(walking!.attributes('aria-pressed')).toBe('true')
    expect(bike!.attributes('aria-pressed')).toBe('false')
    expect(ada!.attributes('aria-pressed')).toBe('false')
  })

  it('setMode emits the chosen travel mode', async () => {
    const wrapper = mount(RouteFilterBar)
    await buttons(wrapper)[1]!.trigger('click')
    expect(wrapper.emitted('update:mode')?.[0]).toEqual(['bike'])
  })

  it('toggleAda emits the opposite of the current value', async () => {
    const wrapper = mount(RouteFilterBar, { props: { ada: false } })
    await buttons(wrapper)[2]!.trigger('click')
    expect(wrapper.emitted('update:ada')?.[0]).toEqual([true])
  })

  it('un-presses the other filters when one is pressed', async () => {
    const wrapper = mount(RouteFilterBar, {
      props: {
        mode: 'walking' as const,
        ada: false,
        'onUpdate:mode': (v: string) => wrapper.setProps({ mode: v as 'walking' | 'bike' }),
        'onUpdate:ada': (v: boolean) => wrapper.setProps({ ada: v }),
      },
    })
    const pressed = () => buttons(wrapper).map((b) => b.attributes('aria-pressed'))

    await buttons(wrapper)[1]!.trigger('click') // bike
    expect(pressed()).toEqual(['false', 'true', 'false'])

    await buttons(wrapper)[2]!.trigger('click') // ADA
    expect(pressed()).toEqual(['false', 'false', 'true'])

    await buttons(wrapper)[0]!.trigger('click') // walking
    expect(pressed()).toEqual(['true', 'false', 'false'])
  })

  it('pressing a mode while ADA is on turns ADA off', async () => {
    const wrapper = mount(RouteFilterBar, { props: { mode: 'walking', ada: true } })
    await buttons(wrapper)[1]!.trigger('click')
    expect(wrapper.emitted('update:ada')?.[0]).toEqual([false])
    expect(wrapper.emitted('update:mode')?.[0]).toEqual(['bike'])
  })
})
