import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/ai/transcript')({
  component: () => (
    <ComingSoon title="Edit by transcript" description="Delete words and the video follows." phase={2} />
  ),
})
