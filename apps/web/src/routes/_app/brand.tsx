import { createFileRoute } from '@tanstack/react-router'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/brand')({
  component: () => (
    <ComingSoon title="Brand kit" description="Logos, colors, fonts and voice for your videos." phase={5} />
  ),
})
