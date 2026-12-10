/**
 * A moon drawn at a point in its cycle: fraction 0 is new (dark), 0.5 full, waxing lit on
 * the right and waning on the left (as seen from a northern hemisphere). Styled by
 * .moon-glyph in components.css.
 */
export default function MoonGlyph({ fraction = 0, size = 18, title }) {
  const r = 10
  const f = ((fraction % 1) + 1) % 1
  const rx = Math.abs(Math.cos(2 * Math.PI * f)) * r
  const waxing = f < 0.5
  // The lit side's edge (a half circle), then back along the terminator (half an ellipse).
  const edge = waxing ? `M 0 ${-r} A ${r} ${r} 0 0 1 0 ${r}` : `M 0 ${-r} A ${r} ${r} 0 0 0 0 ${r}`
  const bulgeLeft = waxing ? f >= 0.25 : f >= 0.75 // the terminator curves through the left side
  const lit = `${edge} A ${rx} ${r} 0 0 ${bulgeLeft ? 1 : 0} 0 ${-r} Z`
  return (
    <svg className="moon-glyph" width={size} height={size} viewBox="-11 -11 22 22" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      <circle className="moon-glyph__dark" r={r} />
      <path className="moon-glyph__lit" d={lit} />
      <circle className="moon-glyph__rim" r={r} />
    </svg>
  )
}
