import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cloudflare } from '@cloudflare/vite-plugin'

// The Cloudflare plugin runs the Worker (worker/index.js, configured in
// wrangler.jsonc) inside the dev server, so `npm run dev` serves the app and
// /api together. `vite build` writes the client and the Worker to dist/.
export default defineConfig({
  plugins: [react(), cloudflare()],
})
