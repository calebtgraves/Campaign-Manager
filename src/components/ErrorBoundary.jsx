/**
 * Catches errors while rendering a page so one bug shows a recoverable message
 * instead of blanking the whole app. The sidebar and top bar keep working.
 */
import { Component } from 'react'
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react'

/** True when the browser is running an older build whose page files were replaced. */
function isStaleBuildError(error) {
  const message = String(error?.message || error)
  return /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i.test(message)
}

export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Page crashed:', error, info?.componentStack)
  }

  componentDidUpdate(prevProps) {
    // Navigating to another page clears the error.
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const stale = isStaleBuildError(error)
    return (
      <div className="crash card card--pad" role="alert">
        <div className="crash__icon">
          <AlertTriangle size={26} />
        </div>
        <h2 className="section-title">{stale ? 'The app was updated' : 'Something went wrong on this page'}</h2>
        <p className="muted">
          {stale
            ? 'This tab is running an older version of Campaign Codex. Reload to get the latest — your campaigns are saved.'
            : 'Your campaigns are saved. Try again, or reload the app if it keeps happening.'}
        </p>
        {!stale && <pre className="crash__detail">{String(error?.message || error)}</pre>}
        <div className="row row--wrap" style={{ justifyContent: 'center' }}>
          {!stale && (
            <button className="btn btn--subtle" onClick={() => this.setState({ error: null })}>
              <RotateCcw size={16} /> Try again
            </button>
          )}
          <button className="btn btn--primary" onClick={() => window.location.reload()}>
            <RefreshCw size={16} /> Reload
          </button>
        </div>
      </div>
    )
  }
}
