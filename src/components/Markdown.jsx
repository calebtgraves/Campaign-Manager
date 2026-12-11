import { useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/**
 * A table's box: a narrow table fills the width, a wide one (a class table) scrolls
 * sideways instead of widening the page or panel. Over a table that scrolls, the mouse
 * wheel scrolls it sideways; at either end the wheel goes back to scrolling the page.
 */
function TableBox({ node: _node, ...props }) {
  const ref = useRef(null)
  useEffect(() => {
    const box = ref.current
    const onWheel = (e) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return // pinch zoom, or already sideways (trackpads)
      const room = box.scrollWidth - box.clientWidth
      if (room <= 1) return
      const step = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * box.clientWidth : e.deltaY
      const atEnd = step > 0 ? box.scrollLeft >= room - 1 : box.scrollLeft <= 0
      if (atEnd) return
      e.preventDefault()
      box.scrollLeft += step
    }
    box.addEventListener('wheel', onWheel, { passive: false }) // a passive listener couldn't stop the page scrolling
    return () => box.removeEventListener('wheel', onWheel)
  }, [])
  return (
    <div className="prose-table" ref={ref}>
      <table {...props} />
    </div>
  )
}

const components = { table: TableBox }

/** Renders SRD markdown text (rules, spells, item descriptions) safely, without raw HTML. */
export default function Markdown({ children }) {
  const text = Array.isArray(children) ? children.join('\n\n') : children || ''
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  )
}
