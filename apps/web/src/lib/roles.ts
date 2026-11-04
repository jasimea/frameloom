/**
 * Workspace roles. Shared by server checks and the UI (to hide what someone can't do).
 * - viewer: watch and comment
 * - editor: create and edit projects, library, templates, brand kits
 * - admin:  + members, invites, AI and integration settings
 * - owner:  + billing and deleting the workspace
 */
export const ROLES = ['owner', 'admin', 'editor', 'viewer'] as const
export type Role = (typeof ROLES)[number]

export const ROLE_RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3, owner: 4 }

export const ROLE_LABEL: Record<Role, string> = {
  owner: 'Owner',
  admin: 'Admin',
  editor: 'Editor',
  viewer: 'Viewer',
}

export const ROLE_HINT: Record<Role, string> = {
  owner: 'Everything, including billing',
  admin: 'Manage members and settings',
  editor: 'Create and edit projects',
  viewer: 'Watch and comment',
}

/** Better Auth's default "member" role (older workspaces) counts as editor. */
export function normalizeRole(r: string | null | undefined): Role {
  if (r === 'owner' || r === 'admin' || r === 'editor' || r === 'viewer') return r
  return 'editor'
}

export const atLeast = (role: string | null | undefined, min: Role) => ROLE_RANK[normalizeRole(role)] >= ROLE_RANK[min]
