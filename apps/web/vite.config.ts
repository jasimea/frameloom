import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  server: { port: 3000, strictPort: true },
  // Pre-bundle heavy client deps so the dev server never reloads mid-session.
  optimizeDeps: { include: ['mediabunny', '@huggingface/transformers', 'idb-keyval', 'zustand', 'immer'] },
  worker: { format: 'es' },
  plugins: [cloudflare({ viteEnvironment: { name: 'ssr' } }), tailwindcss(), tanstackStart(), viteReact()],
})
