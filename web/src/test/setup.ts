import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

afterEach(() => cleanup())

class ResizeObserverMock {
  observe() {}
  unobserve() {}
  disconnect() {}
}

Object.defineProperty(globalThis, 'ResizeObserver', {
  writable: true,
  value: ResizeObserverMock,
})

for (const dimension of ['clientHeight', 'offsetHeight'] as const) {
  Object.defineProperty(HTMLDivElement.prototype, dimension, {
    configurable: true,
    get(this: HTMLDivElement) {
      // Supply the viewport and row measurements that JSDOM cannot compute.
      if (this.getAttribute('role') === 'region') return 560
      if (this.hasAttribute('data-index')) return 180
      return Number(Reflect.get(HTMLElement.prototype, dimension, this) ?? 0)
    },
  })
}
