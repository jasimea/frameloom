import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { ComingSoon } from '@/components/app/page'

export const Route = createFileRoute('/_app/projects')({
  validateSearch: z.object({ new: z.boolean().optional() }),
  component: () => <ComingSoon title="Projects" description="All projects in this workspace." phase={1} />,
})
