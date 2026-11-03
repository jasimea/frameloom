import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/ai/shorts')({
  component: () => (
    <ComingSoon title="Long video to shorts" description="Find the best moments in a long recording." phase={6} />
  ),
})
