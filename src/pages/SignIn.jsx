/**
 * Sign-in / create-account screen, shown until there's a session. Shares the
 * leather-cover card with the first-run Welcome screen.
 */
import { useState } from 'react'
import { Moon, ScrollText, Sun } from 'lucide-react'
import { authClient, signInNext } from '../lib/auth'
import { useUi } from '../state/UiContext'
import { Ornaments, Segmented } from '../components/ui'
import '../styles/welcome.css'

const MODES = [
  { value: 'sign-in', label: 'Sign in' },
  { value: 'sign-up', label: 'Create account' },
]

/** Messages for the error codes Better Auth sends back (as JSON, or as ?error= after a Google redirect). */
const ERRORS = {
  INVALID_EMAIL_OR_PASSWORD: 'That email and password don’t match an account.',
  USER_ALREADY_EXISTS: 'An account with that email already exists. Sign in instead.',
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: 'An account with that email already exists. Sign in instead.',
  PASSWORD_TOO_SHORT: 'Passwords need at least 8 characters.',
  INVALID_EMAIL: 'That doesn’t look like an email address.',
  access_denied: 'Google sign-in was cancelled.',
}

const describe = (error) => ERRORS[error?.code] || ERRORS[error] || error?.message || 'Something went wrong. Please try again.'

/** A Google redirect that failed comes back as /?error=…; read it once and tidy the URL. */
function takeRedirectError() {
  const params = new URLSearchParams(window.location.search)
  const error = params.get('error')
  if (!error) return null
  window.history.replaceState(null, '', window.location.pathname + window.location.hash)
  return describe(error)
}

export default function SignIn({ sessionError }) {
  const { theme, setThemePreference } = useUi()
  const [mode, setMode] = useState('sign-in')
  const [form, setForm] = useState({ name: '', email: '', password: '' })
  const [error, setError] = useState(takeRedirectError)
  const [busy, setBusy] = useState(null) // 'email' | 'google' while a request is out

  const set = (key) => (event) => setForm((f) => ({ ...f, [key]: event.target.value }))
  const signingUp = mode === 'sign-up'
  const canSubmit = form.email.trim() && form.password && (!signingUp || form.name.trim())

  const submit = async (event) => {
    event.preventDefault()
    if (!canSubmit || busy) return
    setBusy('email')
    setError(null)
    const email = form.email.trim()
    const result = signingUp
      ? await authClient.signUp.email({ name: form.name.trim(), email, password: form.password })
      : await authClient.signIn.email({ email, password: form.password })
    // On success the session hook updates and <AuthGate> swaps this screen out.
    if (result.error) {
      setError(describe(result.error))
      setBusy(null)
    }
  }

  const google = async () => {
    setBusy('google')
    setError(null)
    const origin = window.location.origin
    // Keep ?next= (connecting an AI assistant) through the round trip to Google.
    const next = signInNext()
    const callbackURL = next ? `${origin}/?next=${encodeURIComponent(next)}` : `${origin}/`
    const result = await authClient.signIn.social({ provider: 'google', callbackURL, errorCallbackURL: callbackURL })
    // Success navigates away to Google, so only a failure lands here.
    if (result?.error) {
      setError(describe(result.error))
      setBusy(null)
    }
  }

  return (
    <div className="welcome">
      <button
        className="btn btn--subtle btn--icon welcome__theme"
        onClick={() => setThemePreference(theme === 'dark' ? 'light' : 'dark')}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
        title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
      </button>

      <main className="welcome__card card">
        <section className="welcome__cover theme-dark-island">
          <Ornaments />
          <div className="welcome__mark" aria-hidden="true">
            <ScrollText size={28} />
          </div>
          <h1 className="welcome__title">Campaign Codex</h1>
          <p className="welcome__tag">A Dungeon Master’s toolkit for D&amp;D 5e</p>
        </section>

        <section className="welcome__body">
          <h2 className="section-title">{signingUp ? 'Create your account' : 'Welcome back'}</h2>
          <p className="muted">
            {signInNext() ? 'Sign in to connect an AI assistant to your campaigns. ' : ''}
            {signingUp ? 'Your campaigns are saved to your account, so they follow you to any device.' : 'Sign in to open your campaigns.'}
          </p>

          <Segmented
            label="Sign in or create an account"
            options={MODES}
            value={mode}
            onChange={(next) => {
              setMode(next)
              setError(null)
            }}
          />

          <button type="button" className="btn btn--subtle btn--lg btn--block signin__google" onClick={google} disabled={!!busy}>
            <GoogleMark />
            {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
          </button>

          <div className="welcome__divider">
            <span>or with email</span>
          </div>

          <form className="welcome__form" onSubmit={submit} noValidate>
            {signingUp && (
              <label className="field">
                <span className="field__label">Name</span>
                <input className="input welcome__input" name="name" autoComplete="name" value={form.name} onChange={set('name')} />
              </label>
            )}
            <label className="field">
              <span className="field__label">Email</span>
              <input className="input welcome__input" name="email" type="email" autoComplete="email" value={form.email} onChange={set('email')} />
            </label>
            <label className="field">
              <span className="field__label">Password</span>
              <input
                className="input welcome__input"
                name="password"
                type="password"
                autoComplete={signingUp ? 'new-password' : 'current-password'}
                value={form.password}
                onChange={set('password')}
              />
              {signingUp && <span className="field__hint">At least 8 characters.</span>}
            </label>

            {(error || sessionError) && (
              <p className="signin__error" role="alert">
                {error || 'Couldn’t reach the server. Check your connection and try again.'}
              </p>
            )}

            <button className="btn btn--primary btn--lg" type="submit" disabled={!canSubmit || !!busy}>
              {busy === 'email' ? 'One moment…' : signingUp ? 'Create account' : 'Sign in'}
            </button>
          </form>
        </section>
      </main>
    </div>
  )
}

/** Google's "G" mark, as their sign-in branding guidelines ask for. */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
