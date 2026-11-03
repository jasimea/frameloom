import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/ai/dub')({
  component: () => (
    <ComingSoon title="Translate and dub" description="New language versions in the original voice." phase={6} />
  ),
})
