import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/library')({
  component: () => <ComingSoon title="Library" description="Media you can use in any project." phase={5} />,
})
