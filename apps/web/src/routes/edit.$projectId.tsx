import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { z } from 'zod'
import { Button } from '@/components/ui/button'
import { EditorProvider } from '@/features/editor/context'
import { EditorController } from '@/features/editor/controller'
import { Editor } from '@/features/editor/editor'
import { EditorTour } from '@/features/onboarding/editor-tour'
import { getProject } from '@/server/projects'

export const Route = createFileRoute('/edit/$projectId')({
  ssr: false,
  validateSearch: z.object({ tour: z.boolean().optional() }),
  beforeLoad: ({ context, location }) => {
    if (!context.session) throw redirect({ to: '/sign-in', search: { redirect: location.href } })
  },
  loader: ({ params }) => getProject({ data: { id: params.projectId } }),
  head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.doc.name ?? 'Editor'} · Frameloom` }] }),
  pendingComponent: () => (
    <div className="grid h-dvh place-items-center text-sm text-muted-foreground" data-testid="editor-loading">
      Opening video…
    </div>
  ),
  errorComponent: ({ error }) => (
    <div className="grid h-dvh place-items-center p-6 text-center">
      <div className="flex max-w-sm flex-col items-center gap-3">
        <p className="font-medium">We couldn't open this video</p>
        <p className="text-sm text-muted-foreground">{error instanceof Error ? error.message : 'Unknown error'}</p>
        <Button asChild>
          <Link to="/projects">Back to projects</Link>
        </Button>
      </div>
    </div>
  ),
  component: EditorRoute,
})

function EditorRoute() {
  const data = Route.useLoaderData()
  const { tour } = Route.useSearch()
  const navigate = Route.useNavigate()
  const [controller, setController] = useState<EditorController | null>(null)
  useEffect(() => {
    // Created in an effect so each mount (StrictMode mounts twice in dev) owns its controller.
    const c = new EditorController(data.doc, data.revision, {
      access: data.access,
      shared: data.shared,
      folder: data.folder,
    })
    ;(window as unknown as { __frameloom?: EditorController }).__frameloom = c
    setController(c)
    return () => {
      void c.saveNow().finally(() => c.dispose())
    }
  }, [data])
  if (!controller) return <div className="h-dvh bg-background" data-testid="editor-loading" />
  return (
    <EditorProvider value={controller}>
      <Editor />
      {tour && <EditorTour onClose={() => void navigate({ search: {}, replace: true })} />}
    </EditorProvider>
  )
}
