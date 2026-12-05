/**
 * The signed-in user. <AuthGate> shows the sign-in screen until there's a
 * session, so everything inside it can rely on useAuth().user being set.
 */
import { createContext, useCallback, useContext, useMemo } from 'react'
import { authClient, signInNext } from '../lib/auth'
import SignIn from '../pages/SignIn'

const AuthContext = createContext(null)

export function AuthGate({ children }) {
  const { data, isPending, error, refetch } = authClient.useSession()

  const signOut = useCallback(async () => {
    await authClient.signOut()
    // Drop any in-memory state from the previous account.
    window.location.replace(window.location.pathname)
  }, [])

  const value = useMemo(() => ({ user: data?.user ?? null, signOut, refetch }), [data, signOut, refetch])

  // The session check is quick; show the plain themed page rather than flashing a loader.
  if (isPending && !data) return null
  if (!data?.user) return <SignIn sessionError={error} />

  // Signed in on the way to connecting an AI assistant: go back to its consent page.
  const next = signInNext()
  if (next) {
    window.location.replace(next)
    return null
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside <AuthGate>')
  return context
}
