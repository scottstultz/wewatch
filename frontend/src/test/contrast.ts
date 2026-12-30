export type Rgb = [number, number, number]
export interface Color {
  rgb: Rgb
  alpha: number
}

/** "#rrggbb", "rgb(…)" or "rgba(…)" as channels and alpha. */
export function parseColor(color: string): Color {
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    return { rgb: [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)) as Rgb, alpha: 1 }
  }
  // Throws rather than skipping the color, or an unresolved var() would pass unnoticed (#467)
  if (!/^rgba?\(/.test(color)) throw new Error(`Not a color: "${color}"`)
  const [r, g, b, alpha = 1] = (color.match(/[\d.]+/g) ?? []).map(Number)
  return { rgb: [r, g, b], alpha }
}

export function blend(top: Rgb, alpha: number, below: Rgb): Rgb {
  return top.map((c, i) => c * alpha + below[i] * (1 - alpha)) as Rgb
}

/** What a possibly translucent color looks like on top of an opaque one. */
export const over = (top: Color, below: Rgb): Rgb => blend(top.rgb, top.alpha, below)

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(c => {
    const v = c / 255
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio of two opaque colors. */
export function contrast(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
