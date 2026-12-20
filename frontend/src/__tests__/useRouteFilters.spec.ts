import { describe, it, expect } from 'vitest'
import { ref } from 'vue'
import { useRouteFilters } from '../composables/useRouteFilters'
import type { TravelMode } from '../types/route'

function setup(
  initialMode: TravelMode = 'walking',
  initialAda = false,
  initialAvoidStreets = false,
) {
  const mode = ref<TravelMode>(initialMode)
  const ada = ref(initialAda)
  const avoidStreets = ref(initialAvoidStreets)
  return { mode, ada, avoidStreets, ...useRouteFilters(mode, ada, avoidStreets) }
}

describe('useRouteFilters', () => {
  describe('isActive', () => {
    it('marks walking as the only active filter by default', () => {
      const { isActive } = setup()
      expect(isActive('walking')).toBe(true)
      expect(isActive('bike')).toBe(false)
      expect(isActive('ada')).toBe(false)
    })

    it('marks bike as the only active filter when mode is bike', () => {
      const { isActive } = setup('bike')
      expect(isActive('walking')).toBe(false)
      expect(isActive('bike')).toBe(true)
      expect(isActive('ada')).toBe(false)
    })

    it('marks only ADA active when ada is on, even if mode is walking', () => {
      const { isActive } = setup('walking', true)
      expect(isActive('walking')).toBe(false)
      expect(isActive('bike')).toBe(false)
      expect(isActive('ada')).toBe(true)
    })

    it('never reports a mode as active while ada is on', () => {
      const { isActive } = setup('bike', true)
      expect(isActive('bike')).toBe(false)
      expect(isActive('ada')).toBe(true)
    })
  })

  describe('setMode', () => {
    it('switches to bike and keeps ada off', () => {
      const { mode, ada, setMode, isActive } = setup()
      setMode('bike')
      expect(mode.value).toBe('bike')
      expect(ada.value).toBe(false)
      expect(isActive('bike')).toBe(true)
      expect(isActive('walking')).toBe(false)
    })

    it('turns ADA off when a mode is chosen', () => {
      const { mode, ada, setMode, isActive } = setup('walking', true)
      setMode('walking')
      expect(ada.value).toBe(false)
      expect(mode.value).toBe('walking')
      expect(isActive('ada')).toBe(false)
      expect(isActive('walking')).toBe(true)
    })

    it('turns ADA off when switching to bike', () => {
      const { mode, ada, setMode } = setup('walking', true)
      setMode('bike')
      expect(mode.value).toBe('bike')
      expect(ada.value).toBe(false)
    })

    it('leaves avoidStreets untouched', () => {
      const { avoidStreets, setMode } = setup('walking', false, true)
      setMode('bike')
      expect(avoidStreets.value).toBe(true)
    })
  })

  describe('toggleAda', () => {
    it('turns ADA on and selects walking', () => {
      const { mode, ada, toggleAda, isActive } = setup('bike')
      toggleAda()
      expect(ada.value).toBe(true)
      expect(mode.value).toBe('walking')
      expect(isActive('ada')).toBe(true)
      expect(isActive('bike')).toBe(false)
    })

    it('turns ADA off again and goes back to plain walking', () => {
      const { mode, ada, toggleAda, isActive } = setup('walking', true)
      toggleAda()
      expect(ada.value).toBe(false)
      expect(mode.value).toBe('walking')
      expect(isActive('walking')).toBe(true)
      expect(isActive('ada')).toBe(false)
    })

    it('leaves avoidStreets untouched', () => {
      const { avoidStreets, toggleAda } = setup('walking', false, true)
      toggleAda()
      expect(avoidStreets.value).toBe(true)
    })
  })

  describe('toggleAvoidStreets', () => {
    it('toggles avoidStreets independently of mode and ADA', () => {
      const { mode, ada, avoidStreets, toggleAvoidStreets, isActive } = setup('bike', false, false)
      toggleAvoidStreets()
      expect(avoidStreets.value).toBe(true)
      expect(mode.value).toBe('bike')
      expect(isActive('bike')).toBe(true)

      toggleAvoidStreets()
      expect(avoidStreets.value).toBe(false)
      expect(ada.value).toBe(false)
      expect(isActive('bike')).toBe(true)
    })
  })

  it('only ever has one active exclusive filter across any sequence of presses', () => {
    const { setMode, toggleAda, toggleAvoidStreets, isActive } = setup()
    const steps = [
      () => setMode('bike'),
      () => toggleAvoidStreets(),
      () => toggleAda(),
      () => setMode('walking'),
      () => toggleAda(),
      () => toggleAda(),
      () => toggleAvoidStreets(),
      () => setMode('bike'),
    ]
    for (const step of steps) {
      step()
      const active = (['walking', 'bike', 'ada'] as const).filter((f) => isActive(f))
      expect(active).toHaveLength(1)
    }
  })
})