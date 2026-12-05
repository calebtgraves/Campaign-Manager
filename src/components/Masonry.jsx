/**
 * Balanced masonry: each item goes into whichever column is currently shortest,
 * so columns end at similar heights and items still read left-to-right.
 * Heights are measured after render (and on resize) for accurate balancing.
 */
import { useLayoutEffect, useRef, useState } from 'react'

export default function Masonry({ items, getKey, renderItem, minColumnWidth = 300, gap = 16 }) {
  const containerRef = useRef(null)
  const heightsRef = useRef({}) // key -> measured height
  const [columnCount, setColumnCount] = useState(1)
  const [layoutTick, setLayoutTick] = useState(0)

  // Work out how many columns fit, and re-measure when the width changes.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return undefined
    const update = () => {
      const width = el.clientWidth
      setColumnCount(Math.max(1, Math.floor((width + gap) / (minColumnWidth + gap))))
      setLayoutTick((n) => n + 1)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [minColumnWidth, gap])

  // Measure each rendered item so the next layout pass can balance by real height.
  useLayoutEffect(() => {
    const el = containerRef.current
    if (!el) return
    let changed = false
    el.querySelectorAll('[data-masonry-key]').forEach((node) => {
      const key = node.getAttribute('data-masonry-key')
      const h = node.offsetHeight
      if (heightsRef.current[key] !== h) {
        heightsRef.current[key] = h
        changed = true
      }
    })
    if (changed) setLayoutTick((n) => n + 1)
  })

  // Shortest-column placement, using measured heights (or a guess before the first measure).
  const columns = Array.from({ length: columnCount }, () => ({ height: 0, items: [] }))
  for (const item of items) {
    const key = String(getKey(item))
    const target = columns.reduce((shortest, col) => (col.height < shortest.height ? col : shortest), columns[0])
    target.items.push(item)
    target.height += (heightsRef.current[key] ?? 200) + gap
  }

  return (
    <div ref={containerRef} className="masonry" style={{ gap }} data-layout={layoutTick}>
      {columns.map((col, i) => (
        <div key={i} className="masonry__column" style={{ gap }}>
          {col.items.map((item) => {
            const key = String(getKey(item))
            return (
              <div key={key} data-masonry-key={key}>
                {renderItem(item)}
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
