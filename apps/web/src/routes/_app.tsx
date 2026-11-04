import { createFileRoute, Outlet, redirect } from '@tanstack/react-router'
import { AppSidebar, MobileTopBar } from '@/components/app/app-sidebar'
import { VerifyEmailBanner } from '@/components/app/verify-email-banner'

export const Route = createFileRoute('/_app')({
  beforeLoad: ({ context, location }) => {
    if (!context.session) {
      // Visitors to the front door see what Frameloom is; deep links go to sign-in and come back.
      if (location.pathname === '/') throw redirect({ to: '/welcome' })
      throw redirect({ to: '/sign-in', search: { redirect: location.href } })
    }
    return { session: context.session }
  },
  component: AppLayout,
})

function AppLayout() {
  const { session } = Route.useRouteContext()
  return (
    <div className="flex min-h-dvh">
      <AppSidebar session={session} />
      <div className="flex min-w-0 flex-1 flex-col">
        <MobileTopBar session={session} />
        {!session.user.emailVerified && <VerifyEmailBanner email={session.user.email} />}
        <main className="flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
