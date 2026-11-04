import { createFileRoute } from '@tanstack/react-router'
import { mockAllowed } from '@/server/ai.server'

/**
 * A fake company website for testing "Import brand from website" offline.
 * Only served when ALLOW_AI_MOCK=1 (local dev and CI).
 */
const LOGO =
  'iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAABm0lEQVR4nO3dO24DMRAEUZ3LZ/OVdQYbDBYQlHLImk810PlOv3z5+jNoXvQHTI8AcASAIwAcAeAIAEcAOALASQ/w+/PebuakA4gYvBJICoAbo2fFQAHI4bNAIAD02JkgrgLQ42aEuAZAD5oV4QoAPWRmhKMA9HgVII4B0INVQTgCQA9VCSEcgB6oGkIoAD1MRYQwAHqQqgghAPQQlREEqA5AD5ChGAB9eKZeB6APzlgBpgDQh2auAN0B6AMrVICuAPRhlSqAALMbDkAfVLECCDC7AnQBoA+pXAEEmF0BBJhdAQSYXQEEmF0BBJhdAQSYXQEEmF0BBJjdEAARzowvgAC9K0AnABHixxdAgL49AiBC7PgCVAQQIW58AaoCiBAzvgCVAUTYH38bQIS98UMApiPsRoAOACv0EBXHX/GvieD4K/43FBx/xT/nguOv+O9ocPwV/54Ojr/i+wHQ8E98QQMcf8U3ZMDxV3xFCRr+ie+IQcM/8SU9OCkAPjNh9M+kA/hOt8G/kx6gewSAIwAcAeAIAEcAOALAEQDOP3y+/2vD50sjAAAAAElFTkSuQmCC'

const HTML = `<!doctype html><html><head>
<title>Acme Rockets | Fly further</title>
<meta name="description" content="Acme builds friendly rockets for everyone. Bold, playful, a little nerdy.">
<meta name="theme-color" content="#7c3aed">
<link rel="apple-touch-icon" sizes="96x96" href="/api/dev/brand-site/logo.png">
<style>
  body { color: #111111; background: #fafafa }
  .btn { background: #f97316; color: #ffffff } .btn:hover { background: #f97316 }
  .accent { color: #7c3aed } a { color: #7c3aed } .badge { background: #10b981 }
</style></head><body><h1 class="accent">Acme Rockets</h1></body></html>`

export const Route = createFileRoute('/api/dev/brand-site/$')({
  server: {
    handlers: {
      GET: ({ params }) => {
        if (!mockAllowed()) return new Response('Not found', { status: 404 })
        if (params._splat === 'logo.png') {
          const bytes = Uint8Array.from(atob(LOGO), (c) => c.charCodeAt(0))
          return new Response(bytes, { headers: { 'content-type': 'image/png' } })
        }
        return new Response(HTML, { headers: { 'content-type': 'text/html; charset=utf-8' } })
      },
    },
  },
})
