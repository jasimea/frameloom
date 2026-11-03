import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/ai/script')({
  component: () => <ComingSoon title="Script to video" description="Turn a prompt into a full draft." phase={6} />,
})
