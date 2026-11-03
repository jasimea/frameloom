import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/shared')({
  component: () => <ComingSoon title="Shared with me" description="Projects other people invited you to." phase={5} />,
})
