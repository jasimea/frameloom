import { createFileRoute, redirect } from '@tanstack/react-router'
import { z } from 'zod'
import { AuthPage } from '@/components/app/auth-page'

export const Route = createFileRoute('/sign-in')({
  validateSearch: z.object({ redirect: z.string().optional() }),
  beforeLoad: ({ context }) => {
    if (context.session) throw redirect({ to: '/' })
  },
  head: () => ({ meta: [{ title: 'Sign in · Frameloom' }] }),
  component: function Auth() {
    const { redirect: to } = Route.useSearch()
    return <AuthPage mode="sign-in" redirectTo={to} />
  },
})
