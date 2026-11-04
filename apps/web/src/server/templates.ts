import { env } from 'cloudflare:workers'
import { parseProject } from '@frameloom/schema'
import { createServerFn } from '@tanstack/react-start'
import { and, desc, eq } from 'drizzle-orm'
import { z } from 'zod'
import { BUILTIN_TEMPLATES, buildTemplateDoc, builtinTemplate, templateDuration } from '@/features/templates/builtin'
import { projectAccess } from './access.server'
import { createDb, schema } from './db'
import { HttpError, requireActor, requireEditor } from './guard'
import { docKey, insertProject } from './projects.server'
import { uid } from './util'

const templateKey = (id: string) => `templates/${id}.json`

export type TemplateSummary = {
  id: string
  name: string
  category: string
  description: string
  width: number
  height: number
  durationUs: number
  thumbnail: string | null
  builtin: boolean
}

export const listTemplates = createServerFn({ method: 'GET' }).handler(async (): Promise<TemplateSummary[]> => {
  const { workspaceId } = await requireActor()
  const rows = await createDb(env.DB)
    .select()
    .from(schema.template)
    .where(eq(schema.template.workspaceId, workspaceId))
    .orderBy(desc(schema.template.createdAt))
  const team: TemplateSummary[] = rows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category,
    description: 'Saved by your team',
    width: r.width,
    height: r.height,
    durationUs: r.durationUs,
    thumbnail: r.thumbnail,
    builtin: false,
  }))
  const builtins: TemplateSummary[] = BUILTIN_TEMPLATES.map((t) => {
    const doc = buildTemplateDoc(t, 'preview', t.name)
    return {
      id: t.id,
      name: t.name,
      category: t.category,
      description: t.description,
      width: doc.canvas.width,
      height: doc.canvas.height,
      durationUs: templateDuration(doc),
      thumbnail: null,
      builtin: true,
    }
  })
  return [...team, ...builtins]
})

/** Save a project's current document as a team template (media stays in the workspace library). */
export const saveAsTemplate = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      projectId: z.string(),
      name: z.string().trim().min(1).max(80),
      category: z.string().trim().min(1).max(40).default('Team'),
    }),
  )
  .handler(async ({ data }) => {
    const actor = await requireEditor()
    const { row, member } = await projectAccess(actor, data.projectId, 'view')
    if (!member) throw new HttpError(403, 'Only your workspace projects can become templates')
    const obj = await env.MEDIA.get(docKey(data.projectId))
    if (!obj) throw new HttpError(404, 'Project file missing')
    const id = uid()
    await env.MEDIA.put(templateKey(id), await obj.text(), { httpMetadata: { contentType: 'application/json' } })
    await createDb(env.DB).insert(schema.template).values({
      id,
      workspaceId: actor.workspaceId,
      name: data.name,
      category: data.category,
      width: row.width,
      height: row.height,
      durationUs: row.durationUs,
      thumbnail: row.thumbnail,
      createdBy: actor.userId,
    })
    return { id }
  })

/** Start a new project from a template. */
export const startFromTemplate = createServerFn({ method: 'POST' })
  .validator(
    z.object({
      templateId: z.string(),
      name: z.string().trim().min(1).max(120).optional(),
      folderId: z.string().nullable().optional(),
    }),
  )
  .handler(async ({ data }) => {
    const { userId, workspaceId } = await requireEditor()
    const id = uid()
    const b = builtinTemplate(data.templateId)
    if (b) {
      const doc = buildTemplateDoc(b, id, data.name ?? b.name)
      return insertProject({ id, doc, userId, workspaceId, folderId: data.folderId, durationUs: templateDuration(doc) })
    }
    const t = await createDb(env.DB)
      .select()
      .from(schema.template)
      .where(and(eq(schema.template.id, data.templateId), eq(schema.template.workspaceId, workspaceId)))
      .get()
    if (!t) throw new HttpError(404, 'Template not found')
    const obj = await env.MEDIA.get(templateKey(t.id))
    if (!obj) throw new HttpError(404, 'Template file missing')
    const doc = parseProject(await obj.json())
    doc.id = id
    doc.name = data.name ?? t.name
    return insertProject({
      id,
      doc,
      userId,
      workspaceId,
      folderId: data.folderId,
      durationUs: t.durationUs,
      thumbnail: t.thumbnail,
    })
  })

export const deleteTemplate = createServerFn({ method: 'POST' })
  .validator(z.object({ id: z.string() }))
  .handler(async ({ data }) => {
    const { workspaceId } = await requireEditor()
    const t = await createDb(env.DB)
      .select()
      .from(schema.template)
      .where(and(eq(schema.template.id, data.id), eq(schema.template.workspaceId, workspaceId)))
      .get()
    if (!t) throw new HttpError(404, 'Template not found')
    await env.MEDIA.delete(templateKey(t.id))
    await createDb(env.DB).delete(schema.template).where(eq(schema.template.id, t.id))
  })
