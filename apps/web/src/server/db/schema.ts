import { sql } from 'drizzle-orm'
import {
  type AnySQLiteColumn,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'

const ts = (name: string) => integer(name, { mode: 'timestamp_ms' })
const now = sql`(cast(unixepoch('subsecond') * 1000 as integer))`

// ── Better Auth core ──────────────────────────────────────────────
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  createdAt: ts('created_at').notNull().default(now),
  updatedAt: ts('updated_at').notNull().default(now),
  twoFactorEnabled: integer('two_factor_enabled', { mode: 'boolean' }).default(false),
})

/** Better Auth two-factor plugin (TOTP secret + hashed backup codes). */
export const twoFactor = sqliteTable(
  'two_factor',
  {
    id: text('id').primaryKey(),
    secret: text('secret').notNull(),
    backupCodes: text('backup_codes').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    verified: integer('verified', { mode: 'boolean' }).default(true),
    failedVerificationCount: integer('failed_verification_count').default(0),
    lockedUntil: ts('locked_until'),
  },
  (t) => [index('two_factor_user_idx').on(t.userId), index('two_factor_secret_idx').on(t.secret)],
)

export const session = sqliteTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: ts('expires_at').notNull(),
    token: text('token').notNull().unique(),
    createdAt: ts('created_at').notNull().default(now),
    updatedAt: ts('updated_at').notNull().default(now),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    activeOrganizationId: text('active_organization_id'),
  },
  (t) => [index('session_user_idx').on(t.userId)],
)

export const account = sqliteTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: ts('access_token_expires_at'),
    refreshTokenExpiresAt: ts('refresh_token_expires_at'),
    scope: text('scope'),
    password: text('password'),
    createdAt: ts('created_at').notNull().default(now),
    updatedAt: ts('updated_at').notNull().default(now),
  },
  (t) => [index('account_user_idx').on(t.userId)],
)

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').notNull().default(now),
  updatedAt: ts('updated_at').notNull().default(now),
})

// ── Workspaces (Better Auth organization plugin) ─────────────────
export const organization = sqliteTable('organization', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  logo: text('logo'),
  createdAt: ts('created_at').notNull().default(now),
  metadata: text('metadata'),
  /** free | pro | team (kept in sync by the Stripe webhook). */
  plan: text('plan').notNull().default('free'),
  stripeCustomerId: text('stripe_customer_id'),
  stripeSubscriptionId: text('stripe_subscription_id'),
  planRenewsAt: ts('plan_renews_at'),
})

export const member = sqliteTable(
  'member',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [
    index('member_org_idx').on(t.organizationId),
    uniqueIndex('member_org_user_uq').on(t.organizationId, t.userId),
  ],
)

export const invitation = sqliteTable(
  'invitation',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role'),
    status: text('status').notNull().default('pending'),
    expiresAt: ts('expires_at').notNull(),
    createdAt: ts('created_at').notNull().default(now),
    inviterId: text('inviter_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (t) => [index('invitation_org_idx').on(t.organizationId)],
)

// ── Projects & media ─────────────────────────────────────────────
export const project = sqliteTable(
  'project',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    fps: integer('fps').notNull(),
    durationUs: integer('duration_us').notNull().default(0),
    /** Small JPEG data URL for cards. */
    thumbnail: text('thumbnail'),
    revision: integer('revision').notNull().default(0),
    status: text('status').notNull().default('draft'),
    folderId: text('folder_id').references((): AnySQLiteColumn => folder.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().default(now),
    updatedAt: ts('updated_at').notNull().default(now),
    deletedAt: ts('deleted_at'),
  },
  (t) => [index('project_ws_updated_idx').on(t.workspaceId, t.updatedAt), index('project_folder_idx').on(t.folderId)],
)

// ── Organising & sharing ─────────────────────────────────────────
/** A project: a named group of videos (e.g. a client) with its own brand kit. */
export const folder = sqliteTable(
  'folder',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull().default('#f97316'),
    /** The project's brand kit: every new video in it starts with this brand. */
    brandKitId: text('brand_kit_id').references((): AnySQLiteColumn => brandKit.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('folder_ws_idx').on(t.workspaceId)],
)

/** A project shared with someone outside (or inside) the workspace, by email. */
export const projectShare = sqliteTable(
  'project_share',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    /** Filled in once the person signs in (or immediately if they already have an account). */
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    access: text('access').notNull().default('view'),
    invitedBy: text('invited_by')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [
    primaryKey({ columns: [t.projectId, t.email] }),
    index('share_email_idx').on(t.email),
    index('share_user_idx').on(t.userId),
  ],
)

/** Which projects use which library assets (kept in sync on save). */
export const assetUsage = sqliteTable(
  'asset_usage',
  {
    assetId: text('asset_id')
      .notNull()
      .references(() => asset.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.assetId, t.projectId] }), index('usage_project_idx').on(t.projectId)],
)

/** Workspace templates (built-in templates live in code). The document is in R2. */
export const template = sqliteTable(
  'template',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    category: text('category').notNull().default('Team'),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    durationUs: integer('duration_us').notNull().default(0),
    thumbnail: text('thumbnail'),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('template_ws_idx').on(t.workspaceId)],
)

export const brandKit = sqliteTable(
  'brand_kit',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** JSON: everything else (colours, fonts, logo, caption style, watermark, intro/outro, voice). */
    data: text('data').notNull().default('{}'),
    createdAt: ts('created_at').notNull().default(now),
    updatedAt: ts('updated_at').notNull().default(now),
  },
  (t) => [index('brand_ws_idx').on(t.workspaceId)],
)

export const asset = sqliteTable(
  'asset',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => project.id, { onDelete: 'set null' }),
    uploaderId: text('uploader_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    durationUs: integer('duration_us').notNull().default(0),
    width: integer('width').notNull().default(0),
    height: integer('height').notNull().default(0),
    hasAudio: integer('has_audio', { mode: 'boolean' }).notNull().default(false),
    hasVideo: integer('has_video', { mode: 'boolean' }).notNull().default(false),
    r2Key: text('r2_key').notNull(),
    uploadId: text('upload_id'),
    status: text('status').notNull().default('uploading'),
    thumbnail: text('thumbnail'),
    /** JSON string array of tags for library search. */
    tags: text('tags').notNull().default('[]'),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('asset_ws_idx').on(t.workspaceId), index('asset_project_idx').on(t.projectId)],
)

// ── AI settings & usage ──────────────────────────────────────────
export const aiSetting = sqliteTable('ai_setting', {
  workspaceId: text('workspace_id')
    .primaryKey()
    .references(() => organization.id, { onDelete: 'cascade' }),
  assistantModel: text('assistant_model').notNull().default('anthropic/claude-sonnet-5.5'),
  monthlyLimitCents: integer('monthly_limit_cents').notNull().default(5000),
  updatedAt: ts('updated_at').notNull().default(now),
})

export const usageEvent = sqliteTable(
  'usage_event',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    feature: text('feature').notNull(),
    model: text('model').notNull(),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    /** Millionths of a dollar, as reported by the provider (0 if unknown). */
    costMicros: integer('cost_micros').notNull().default(0),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('usage_ws_created_idx').on(t.workspaceId, t.createdAt)],
)

// ── Review & collaboration ───────────────────────────────────────
/** A secret link that lets anyone watch (and optionally comment on) a project without an account. */
export const reviewLink = sqliteTable(
  'review_link',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    allowComments: integer('allow_comments', { mode: 'boolean' }).notNull().default(true),
    expiresAt: ts('expires_at'),
    revokedAt: ts('revoked_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('review_project_idx').on(t.projectId)],
)

export const comment = sqliteTable(
  'comment',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    /** Signed-in author, or a guest name for review-link comments. */
    authorId: text('author_id').references(() => user.id, { onDelete: 'set null' }),
    guestName: text('guest_name'),
    timeUs: integer('time_us').notNull().default(0),
    body: text('body').notNull(),
    resolved: integer('resolved', { mode: 'boolean' }).notNull().default(false),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('comment_project_idx').on(t.projectId, t.createdAt)],
)

export const notification = sqliteTable(
  'notification',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    title: text('title').notNull(),
    body: text('body').notNull().default(''),
    href: text('href'),
    readAt: ts('read_at'),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('notification_user_idx').on(t.userId, t.createdAt)],
)

/** Per-user delivery choices per event kind (missing row = defaults). */
export const notificationPref = sqliteTable(
  'notification_pref',
  {
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    event: text('event').notNull(),
    inApp: integer('in_app', { mode: 'boolean' }).notNull().default(true),
    email: integer('email', { mode: 'boolean' }).notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.userId, t.event] })],
)

export const webhook = sqliteTable(
  'webhook',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    secret: text('secret').notNull(),
    /** JSON array of event names. */
    events: text('events').notNull().default('[]'),
    lastStatus: integer('last_status'),
    lastAt: ts('last_at'),
    createdAt: ts('created_at').notNull().default(now),
  },
  (t) => [index('webhook_ws_idx').on(t.workspaceId)],
)

// ── Cloud render ─────────────────────────────────────────────────
/**
 * A server-side export: a headless Chrome in a container opens /render/:id and runs the same export
 * engine as the browser. The runner authenticates with a one-off token (only its hash is stored).
 */
export const renderJob = sqliteTable(
  'render_job',
  {
    id: text('id').primaryKey(),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => project.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** queued → running → done | error | cancelled */
    status: text('status').notNull().default('queued'),
    /** JSON RenderOptions. */
    options: text('options').notNull(),
    fileName: text('file_name').notNull(),
    tokenHash: text('token_hash').notNull(),
    progress: integer('progress').notNull().default(0),
    stage: text('stage').notNull().default('Waiting for a render machine'),
    error: text('error'),
    outputKey: text('output_key'),
    uploadId: text('upload_id'),
    size: integer('size'),
    mime: text('mime'),
    durationUs: integer('duration_us').notNull().default(0),
    heartbeatAt: ts('heartbeat_at'),
    createdAt: ts('created_at').notNull().default(now),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
  },
  (t) => [index('render_ws_idx').on(t.workspaceId, t.createdAt), index('render_status_idx').on(t.status)],
)
