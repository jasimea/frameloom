import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import tailwindcss from '@tailwindcss/vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/**
 * On-device Whisper runs on onnxruntime-web, whose wasm (~26 MB) is over the 25 MiB limit for a
 * Workers static asset. We load that one file from jsDelivr at the exact installed version (the
 * CSP allows it) and keep it out of the build.
 */
function ortVersion() {
  // Windows resolves with backslashes; normalise so the slice below finds the package root.
  const transformers = createRequire(import.meta.url)
    .resolve('@huggingface/transformers')
    .replaceAll('\\', '/')
  const root = transformers.slice(0, transformers.lastIndexOf('/@huggingface/transformers/'))
  return (JSON.parse(readFileSync(join(root, 'onnxruntime-web/package.json'), 'utf8')) as { version: string }).version
}

const dropOrtWasm = (): Plugin => ({
  name: 'frameloom:drop-ort-wasm',
  apply: 'build',
  generateBundle(_opts, bundle) {
    for (const name of Object.keys(bundle)) if (/ort-wasm[^/]*\.wasm$/.test(name)) delete bundle[name]
  },
})

/**
 * Cloud render runs in a container. Local dev and tests don't need Docker: unless CONTAINERS=1, the
 * dev server skips containers and leaves jobs for something to open the runner page (tests do).
 */
const devContainers = process.env.CONTAINERS === '1'

export default defineConfig(({ command }) => ({
  resolve: { tsconfigPaths: true },
  server: {
    port: 3000,
    strictPort: true,
    // Test output (reports, screenshots, traces) must never reload pages that tests are driving.
    watch: { ignored: ['**/test-results/**', '**/playwright-report/**', '**/.wrangler/**'] },
  },
  define: { __ORT_VERSION__: JSON.stringify(ortVersion()) },
  // Pre-bundle heavy client deps so the dev server never reloads mid-session.
  optimizeDeps: {
    include: ['mediabunny', '@mediabunny/aac-encoder', '@huggingface/transformers', 'idb-keyval', 'zustand', 'immer'],
  },
  worker: { format: 'es', plugins: () => [dropOrtWasm()] },
  plugins: [
    cloudflare({
      viteEnvironment: { name: 'ssr' },
      config:
        command === 'serve' && !devContainers
          ? (c) => ({ dev: { ...c.dev, enable_containers: false }, vars: { ...c.vars, RENDER_RUNNER: 'manual' } })
          : undefined,
    }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    dropOrtWasm(),
  ],
}))
