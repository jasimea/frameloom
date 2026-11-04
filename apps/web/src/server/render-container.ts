import { Container } from '@cloudflare/containers'

/**
 * One container per cloud render (addressed by job id). It runs apps/render: headless Google Chrome
 * opens the job's /render/:id page, which does the work. The process exits when the page reports
 * back, which stops the container; `sleepAfter` is only the safety net.
 */
export class RenderContainer extends Container {
  defaultPort = 8080
  sleepAfter = '80m'
  enableInternet = true
}
