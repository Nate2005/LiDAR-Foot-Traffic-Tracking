import type { Ref } from 'vue'
import type { TravelMode } from '../types/route'

export type FilterKey = TravelMode | 'ada'

/**
 * Logic for the Walking / Bike / ADA buttons.
 * Exactly one button is pressed at a time. ADA means "walking + accessible".
 */
export function useRouteFilters(mode: Ref<TravelMode>, ada: Ref<boolean>) {
  function isActive(filter: FilterKey): boolean {
    if (filter === 'ada') return ada.value
    return !ada.value && mode.value === filter
  }

  function setMode(next: TravelMode) {
    ada.value = false
    mode.value = next
  }

  // Pressing ADA again goes back to plain walking.
  function toggleAda() {
    mode.value = 'walking'
    ada.value = !ada.value
  }

  return { isActive, setMode, toggleAda }
}
