const RGB_COLOR =
  /^rgba?\(\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))(?:\s*,\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+))\s*)?\)$/i

function parseOpaqueSrgb(value: string, name: string): [number, number, number] {
  const match = RGB_COLOR.exec(value)
  const functionName = value.slice(0, value.indexOf('(')).toLowerCase()
  const alpha = match?.[4]

  if (
    !match ||
    (functionName === 'rgba' && alpha === undefined) ||
    (functionName === 'rgb' && alpha !== undefined)
  ) {
    throw new TypeError(`${name} must be an opaque computed sRGB color; received "${value}"`)
  }

  const channels: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 255)) {
    throw new TypeError(`${name} has an out-of-range sRGB channel; received "${value}"`)
  }

  if (alpha !== undefined && Number(alpha) !== 1) {
    throw new TypeError(`${name} must be opaque; received "${value}"`)
  }

  return channels
}

function linearize(channel: number): number {
  const normalized = channel / 255
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
}

function relativeLuminance([red, green, blue]: [number, number, number]): number {
  return 0.2126 * linearize(red) + 0.7152 * linearize(green) + 0.0722 * linearize(blue)
}

export function contrastRatio(foreground: string, background: string): number {
  const foregroundLuminance = relativeLuminance(parseOpaqueSrgb(foreground, 'foreground'))
  const backgroundLuminance = relativeLuminance(parseOpaqueSrgb(background, 'background'))
  const lighter = Math.max(foregroundLuminance, backgroundLuminance)
  const darker = Math.min(foregroundLuminance, backgroundLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}
