/**
 * Light / dark theme. The preference ("light" | "dark" | "system") is stored
 * per browser (not per campaign) and applied as <html data-theme="...">.
 * index.html runs the same logic inline before first paint to avoid a flash.
 */
const THEME_KEY = 'codex:theme'

export function getThemePreference() {
  const saved = localStorage.getItem(THEME_KEY)
  return saved === 'light' || saved === 'dark' ? saved : 'system'
}

export function resolveTheme(preference) {
  if (preference === 'light' || preference === 'dark') return preference
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function applyTheme(preference) {
  if (preference === 'system') localStorage.removeItem(THEME_KEY)
  else localStorage.setItem(THEME_KEY, preference)
  document.documentElement.dataset.theme = resolveTheme(preference)
}
