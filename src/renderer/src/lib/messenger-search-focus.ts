import { hasVisibleOverlay } from './overlay-interaction/visible-overlay'
let focusSearch: (() => void) | null = null

export function registerMessengerSearch(focus: () => void): () => void {
  focusSearch = focus
  return () => {
    if (focusSearch === focus) {
      focusSearch = null
    }
  }
}

export function focusMessengerSearch(): boolean {
  if (!focusSearch || hasVisibleOverlay()) {
    return false
  }
  focusSearch()
  return true
}
