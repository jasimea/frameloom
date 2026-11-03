import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/templates')({
  component: () => <ComingSoon title="Templates" description="Start from a proven format." phase={5} />,
})
