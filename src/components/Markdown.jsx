import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

/** Renders SRD markdown text (rules, spells, item descriptions) safely, without raw HTML. */
export default function Markdown({ children }) {
  const text = Array.isArray(children) ? children.join('\n\n') : children || ''
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown>
    </div>
  )
}
