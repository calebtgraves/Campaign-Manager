import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createHashRouter, RouterProvider } from 'react-router-dom'
import App from './App'
import ErrorBoundary from './components/ErrorBoundary'
import { AuthGate } from './state/AuthContext'
import { CampaignProvider } from './state/CampaignContext'
import { LibraryProvider } from './state/LibraryContext'
import { UiProvider } from './state/UiContext'
import './styles/base.css'
import './styles/components.css'
import './styles/layout.css'

// UiProvider sits outside the auth gate so the sign-in screen has the theme.
function Root() {
  return (
    <UiProvider>
      <AuthGate>
        <LibraryProvider>
          <CampaignProvider>
            <ErrorBoundary>
              <App />
            </ErrorBoundary>
          </CampaignProvider>
        </LibraryProvider>
      </AuthGate>
    </UiProvider>
  )
}

// A hash router keeps deep links working on GitHub Pages (no server rewrites).
// It's a data router so pages can block navigation (e.g. an unsaved NPC).
// App renders its own <Routes> beneath this catch-all route.
const router = createHashRouter([{ path: '*', element: <Root /> }])

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
