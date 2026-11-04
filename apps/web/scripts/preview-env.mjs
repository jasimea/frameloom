// Local settings for running the production build with `vite preview` (performance tests).
// Copies .dev.vars when present, then points the app at the preview port and enables the test model.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const port = process.argv[2] ?? '4173'
const lines = existsSync('.dev.vars')
  ? readFileSync('.dev.vars', 'utf8')
      .split('\n')
      .filter((l) => l.trim() && !/^(APP_URL|ALLOW_AI_MOCK)=/.test(l))
  : []
if (!lines.some((l) => l.startsWith('BETTER_AUTH_SECRET=')))
  lines.push(`BETTER_AUTH_SECRET=${randomBytes(32).toString('hex')}`)
lines.push(`APP_URL=http://localhost:${port}`, 'ALLOW_AI_MOCK=1')
writeFileSync('dist/server/.dev.vars', `${lines.join('\n')}\n`)
console.log(`dist/server/.dev.vars written for http://localhost:${port}`)
