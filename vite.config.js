import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Relative asset paths so the built app works from any folder or static host.
// The production build goes to dist/.
export default defineConfig({
  plugins: [react()],
  base: './',
})
