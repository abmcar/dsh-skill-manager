/**
 * jsdom has no layout. Give the search results viewport and each virtual-list row a height,
 * so the virtual list has something to measure. Call once per test file.
 */
import { afterEach, beforeEach, vi } from 'vitest'

/** Height of every row. */
export const ROW_HEIGHT = 64

/** Viewport height in the current test; five rows unless a test changes it. */
export const layout = { viewportHeight: 5 * ROW_HEIGHT }

export function useFakeLayout(): void {
  beforeEach(() => {
    layout.viewportHeight = 5 * ROW_HEIGHT
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-results-viewport')) return layout.viewportHeight
      return this.hasAttribute('data-index') ? ROW_HEIGHT : 0
    })
  })
  afterEach(() => { vi.restoreAllMocks() })
}
