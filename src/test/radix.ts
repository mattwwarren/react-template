const STUBS: Array<[string, () => unknown]> = [
  ['scrollIntoView', () => undefined],
  ['hasPointerCapture', () => false],
  ['setPointerCapture', () => undefined],
  ['releasePointerCapture', () => undefined],
]

/** What a Radix Select needs to open in jsdom. Returns the restore. */
export function stubSelectPointerApis(): () => void {
  for (const [name, value] of STUBS) {
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, value })
  }
  return () => {
    for (const [name] of STUBS) Reflect.deleteProperty(HTMLElement.prototype, name)
  }
}
