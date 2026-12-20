import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import RouteFilterBar from '../components/RouteFilterBar.vue'

function buttons(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('button')
}

describe('RouteFilterBar', () => {
  it('defaults to walking with ADA and avoidStreets off', () => {
    const wrapper = mount(RouteFilterBar)
    const [walking, bike, ada, avoidStreets] = buttons(wrapper)
    expect(walking!.attributes('aria-pressed')).toBe('true')
    expect(bike!.attributes('aria-pressed')).toBe('false')
    expect(ada!.attributes('aria-pressed')).toBe('false')
    expect(avoidStreets!.attributes('aria-pressed')).toBe('false')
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

  it('toggleAvoidStreets emits the opposite of the current value', async () => {
    const wrapper = mount(RouteFilterBar, { props: { avoidStreets: false } })
    await buttons(wrapper)[3]!.trigger('click')
    expect(wrapper.emitted('update:avoidStreets')?.[0]).toEqual([true])
  })

  it('un-presses the other exclusive filters when one is pressed, without clearing avoidStreets', async () => {
    const wrapper = mount(RouteFilterBar, {
      props: {
        mode: 'walking' as const,
        ada: false,
        avoidStreets: true,
        'onUpdate:mode': (v: string) => wrapper.setProps({ mode: v as 'walking' | 'bike' }),
        'onUpdate:ada': (v: boolean) => wrapper.setProps({ ada: v }),
        'onUpdate:avoidStreets': (v: boolean) => wrapper.setProps({ avoidStreets: v }),
      },
    })
    const pressed = () => buttons(wrapper).map((b) => b.attributes('aria-pressed'))

    await buttons(wrapper)[1]!.trigger('click') // bike
    expect(pressed()).toEqual(['false', 'true', 'false', 'true'])

    await buttons(wrapper)[2]!.trigger('click') // ADA
    expect(pressed()).toEqual(['false', 'false', 'true', 'true'])

    await buttons(wrapper)[0]!.trigger('click') // walking
    expect(pressed()).toEqual(['true', 'false', 'false', 'true'])

    await buttons(wrapper)[3]!.trigger('click') // toggle avoidStreets off
    expect(pressed()).toEqual(['true', 'false', 'false', 'false'])
  })

  it('pressing a mode while ADA is on turns ADA off', async () => {
    const wrapper = mount(RouteFilterBar, { props: { mode: 'walking', ada: true } })
    await buttons(wrapper)[1]!.trigger('click')
    expect(wrapper.emitted('update:ada')?.[0]).toEqual([false])
    expect(wrapper.emitted('update:mode')?.[0]).toEqual(['bike'])
  })
})