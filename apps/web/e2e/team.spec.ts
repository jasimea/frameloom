import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { type Browser, expect, type Page, test } from '@playwright/test'
import { open, signUp, uniqueUser, verifyEmail } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)
type Win = { __frameloom: { doc: { id: string } } }

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s) — what an authenticator app would show. */
function totp(secret: string, at = Date.now()) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = ''
  for (const c of secret.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0')
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => Number.parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / 30)))
  const h = createHmac('sha1', key).update(counter).digest()
  const o = h[h.length - 1]! & 15
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0')
}

async function newPage(browser: Browser) {
  return (await browser.newContext()).newPage()
}

async function project(page: Page, name: string) {
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create project' }).click()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  return page.url().split('/edit/')[1]!.split('?')[0]!
}

test.describe.configure({ mode: 'serial' })

test('team: invite by link, roles are enforced, notifications, leave and remove', async ({ browser }) => {
  test.setTimeout(180_000)
  const owner = await newPage(browser)
  const o = await signUp(owner)
  const pid = await project(owner, 'Team launch')

  // Invite a viewer (no account yet).
  await open(owner, '/settings/members')
  const v = uniqueUser()
  await owner.getByLabel('Email to invite').fill(v.email)
  await owner.getByRole('combobox', { name: 'Role for invite' }).click()
  await owner.getByRole('option', { name: 'Viewer' }).click()
  await owner.getByTestId('send-invite').click()
  const link = (await owner.getByTestId('invite-link').locator('code').textContent())!.trim()
  await expect(owner.getByTestId('invite-list')).toContainText(v.email)
  // Free plan: 2 seats (owner + this invite) — a third invite is refused.
  await owner.getByLabel('Email to invite').fill('third@example.com')
  await expect(owner.getByTestId('send-invite')).toBeDisabled()

  // The invitee signs up from the link and accepts.
  const viewer = await newPage(browser)
  await open(viewer, new URL(link).pathname)
  await expect(viewer.getByRole('heading', { name: /Join/ })).toBeVisible()
  await viewer.getByTestId('invite-sign-up').click()
  await viewer.getByLabel('Full name').fill(v.name)
  await viewer.getByLabel('Email').fill(v.email)
  await viewer.getByLabel('Password').fill(v.password)
  await viewer.getByRole('button', { name: 'Create account' }).click()
  await expect(viewer).toHaveURL(/\/invite\//)
  // Unconfirmed addresses can't accept; the confirmation link brings them back here.
  await expect(viewer.getByTestId('invite-verify')).toBeVisible()
  await expect(viewer.getByTestId('accept-invite')).toBeDisabled()
  await verifyEmail(viewer, v.email)
  await expect(viewer).toHaveURL(/\/invite\//)
  await viewer.getByTestId('accept-invite').click()
  await expect(viewer.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
  await expect(viewer.getByTestId('workspace-switcher')).toContainText(`${o.name.split(' ')[0]}`)

  // Owner hears about it.
  await open(owner, '/projects')
  await expect(owner.getByTestId('notifications-button').filter({ visible: true })).toHaveAccessibleName(/1 unread/, {
    timeout: 30_000,
  })
  await owner.getByTestId('notifications-button').filter({ visible: true }).click()
  await expect(owner.getByTestId('notification').first()).toContainText(`${v.name} joined`)
  await owner.keyboard.press('Escape')

  // Viewer: sees the project, opens it view-only, can't create projects but can comment.
  await open(viewer, '/projects')
  await expect(viewer.getByTestId('project-card')).toContainText('Team launch')
  await open(viewer, `/edit/${pid}`)
  await viewer.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await expect(viewer.getByTestId('save-state')).toHaveText('View only')
  await viewer.getByTestId('comments-button').click()
  await viewer.getByLabel('New comment').fill('Love the opening!')
  await viewer.getByTestId('add-comment').click()
  await expect(viewer.getByTestId('comment-list')).toContainText('Love the opening!')
  await open(viewer, '/projects?new=true')
  await viewer.getByRole('button', { name: 'Create project' }).click()
  await expect(viewer.getByText(/needs the Editor role/)).toBeVisible()

  // Owner promotes them to editor; now they can create.
  await open(owner, '/settings/members')
  await owner.getByRole('combobox', { name: `Role for ${v.email}` }).click()
  await owner.getByRole('option', { name: 'Editor' }).click()
  await expect(owner.getByText(/is now Editor/)).toBeVisible()
  await open(viewer, '/projects?new=true')
  await viewer.getByRole('button', { name: 'Create project' }).click()
  await expect(viewer).toHaveURL(/\/edit\//)

  // Owner removes them; the workspace disappears from their session.
  await owner.reload()
  await owner.getByRole('button', { name: `Remove ${v.email}` }).click()
  await expect(owner.getByTestId('member-row')).toHaveCount(1)
  await open(viewer, '/projects')
  await expect(viewer.getByTestId('project-card').filter({ hasText: 'Team launch' })).toHaveCount(0)

  // Last owner can't leave.
  await owner.getByRole('button', { name: 'Leave' }).click()
  await expect(owner.getByText(/last owner can’t leave/)).toBeVisible()
})

test('review links: guests watch and comment; the team sees, resolves and is notified', async ({ browser }) => {
  test.setTimeout(150_000)
  const owner = await newPage(browser)
  await signUp(owner)
  await project(owner, 'Client cut')
  await owner.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await owner.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(owner.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })

  await owner.getByTestId('share-menu').click()
  await owner.getByTestId('open-review-links').click()
  await owner.getByTestId('create-review-link').click()
  const url = (await owner.getByTestId('review-link-row').first().locator('code').textContent())!.trim()
  await owner.keyboard.press('Escape')

  // A guest (no account) watches and comments.
  const guest = await newPage(browser)
  await guest.goto(new URL(url).pathname)
  await expect(guest.getByTestId('review-title')).toHaveText('Client cut')
  // Media streams through the token: the canvas shows the frame.
  await expect
    .poll(
      () =>
        guest.getByTestId('review-canvas').evaluate((c: HTMLCanvasElement) => {
          const d = c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data
          return d[0]! + d[1]! + d[2]!
        }),
      { timeout: 20_000 },
    )
    .toBeGreaterThan(30)
  await guest.getByTestId('review-play').click()
  await guest.waitForTimeout(1200)
  await guest.getByTestId('review-play').click()
  await guest.getByLabel('Your name').fill('Riya (client)')
  await guest.getByLabel('Comment', { exact: true }).fill('Can we make the logo bigger here?')
  await guest.getByTestId('review-send').click()
  await expect(guest.getByTestId('review-comments')).toContainText('Can we make the logo bigger here?')
  // A broken token shows a clear error.
  await guest.goto('/review/not-a-real-token-at-all-123')
  await expect(guest.getByText('This review link doesn’t work')).toBeVisible()

  // Team side: notification, marker, resolve.
  await owner.reload()
  await owner.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await expect(owner.getByTestId('comment-marker')).toHaveCount(1, { timeout: 30_000 })
  await expect(owner.getByTestId('comments-button')).toHaveAccessibleName('Comments: 1 open')
  await owner.getByTestId('comments-button').click()
  await expect(owner.getByTestId('comment-list')).toContainText('Riya (client)')
  await owner.getByTestId('comment-list').locator('li').first().hover()
  await owner.getByTestId('resolve-comment').click()
  await expect(owner.getByTestId('comment-list')).toContainText('No open comments')
  await owner.keyboard.press('Escape')
  await expect(owner.getByTestId('comments-button')).toHaveAccessibleName('Comments: 0 open')
  await expect(owner.getByTestId('comment-marker')).toHaveCount(0)
  await open(owner, '/')
  await owner.getByTestId('notifications-button').filter({ visible: true }).click()
  await expect(owner.getByTestId('notification').first()).toContainText('Riya (client) commented on Client cut')
})

test('security: two-step sign-in with an authenticator code, backup codes and sessions', async ({ browser }) => {
  test.setTimeout(120_000)
  const page = await newPage(browser)
  const u = await signUp(page)
  await open(page, '/settings/security')
  await page.getByLabel('Confirm with your password').fill(u.password)
  await page.getByTestId('toggle-2fa').click()
  const secret = (await page.getByTestId('totp-secret').textContent())!.trim()
  const backup = (await page.getByTestId('backup-codes').locator('span').first().textContent())!.trim()
  await page.getByLabel('6-digit code').fill(totp(secret))
  await page.getByTestId('verify-2fa').click()
  await expect(page.getByTestId('two-factor-on')).toBeVisible()

  // Sign out, sign in: password is not enough any more.
  const fresh = await newPage(browser)
  await open(fresh, '/sign-in')
  await fresh.getByLabel('Email').fill(u.email)
  await fresh.getByLabel('Password', { exact: true }).fill(u.password)
  await fresh.getByRole('button', { name: 'Sign in' }).click()
  await expect(fresh).toHaveURL(/\/two-factor/)
  await fresh.locator('html[data-hydrated="true"]').waitFor()
  await fresh.getByLabel('Code').fill('000000')
  await fresh.getByRole('button', { name: 'Verify' }).click()
  await expect(fresh.getByRole('alert')).toBeVisible()
  await fresh.getByLabel('Code').fill(totp(secret))
  await fresh.getByRole('button', { name: 'Verify' }).click()
  await expect(fresh.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()

  // A backup code works once.
  const third = await newPage(browser)
  await open(third, '/sign-in')
  await third.getByLabel('Email').fill(u.email)
  await third.getByLabel('Password', { exact: true }).fill(u.password)
  await third.getByRole('button', { name: 'Sign in' }).click()
  await expect(third).toHaveURL(/\/two-factor/)
  await third.locator('html[data-hydrated="true"]').waitFor()
  await third.getByRole('button', { name: 'Use a backup code' }).click()
  await third.getByLabel('Backup code').fill(backup)
  await third.getByRole('button', { name: 'Verify' }).click()
  await expect(third.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()

  // Sessions: three devices; sign the others out.
  await open(page, '/settings/security')
  await expect(page.getByTestId('session-row')).toHaveCount(3)
  await page.getByTestId('revoke-others').click()
  await expect(page.getByTestId('session-row')).toHaveCount(1)
})

test('plans, usage, storage, webhooks, data export and account deletion', async ({ browser }) => {
  // Long (AI, uploads, webhooks, export); CI runners under full-suite load need the headroom.
  test.setTimeout(240_000)
  const page = await newPage(browser)
  const u = await signUp(page)
  await page.addInitScript(() => localStorage.setItem('frameloom:ai', 'mock'))

  // Billing without Stripe keys explains itself; Free limits export to 1080p + a mark.
  await open(page, '/settings/billing')
  await expect(page.getByTestId('plan-free')).toContainText('Current')
  await expect(page.getByTestId('billing-not-configured')).toBeVisible()
  await project(page, 'Plan test')
  await page.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await page.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await page.getByTestId('open-export').click()
  await expect(page.getByRole('radio', { name: '4K' })).toBeDisabled()
  await expect(page.getByTestId('plan-export-note')).toContainText('Made with Frameloom')
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('save-state')).toHaveAttribute('data-state', 'saved', { timeout: 30_000 })
  // Pro (switched by the test-only route) lifts both.
  expect((await page.request.post('/api/dev/plan', { data: { plan: 'pro' } })).status()).toBe(200)
  await page.reload()
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('open-export').click()
  await expect(page.getByRole('radio', { name: '4K' })).toBeEnabled()
  await expect(page.getByTestId('plan-export-note')).toHaveCount(0)
  await page.keyboard.press('Escape')

  // Usage shows AI spend by feature after using the assistant.
  await page.getByLabel('Message the assistant').fill('Make it 9:16')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByTestId('assistant-message').last()).toContainText('Done', { timeout: 60_000 })
  await open(page, '/settings/usage')
  await expect(page.getByTestId('usage-table')).toContainText('Assistant')
  await expect(page.getByTestId('usage-meters')).toContainText('of 3')

  // Storage: unused media can be cleaned up.
  await open(page, '/library')
  await page.getByTestId('library-input').setInputFiles(fx('tone.m4a'))
  await expect(page.getByTestId('library-card')).toHaveCount(2, { timeout: 30_000 })
  await open(page, '/settings/storage')
  await expect(page.getByTestId('unused-media')).toContainText('tone.m4a')
  await expect(page.getByTestId('unused-media')).not.toContainText('clip-a.mp4')
  await page.getByRole('checkbox', { name: 'Select tone.m4a' }).check()
  await page.getByTestId('delete-unused').click()
  await expect(page.getByText(/Deleted 1 file/)).toBeVisible()

  // Webhooks: signed delivery to a receiver.
  await open(page, '/settings/integrations')
  await page.getByLabel('Webhook URL').fill('http://localhost:3000/api/dev/webhook-sink')
  await page.getByTestId('add-webhook').click()
  await expect(page.getByTestId('webhook-secret')).toContainText('whsec_')
  // The dev server delivers to itself; under parallel load one delivery can time out, so retry.
  await expect(async () => {
    await page.getByTestId('test-webhooks').click()
    await expect(page.getByTestId('webhook-status')).toHaveText('204', { timeout: 10_000 })
  }).toPass({ timeout: 45_000 })

  // Data export, then delete the account.
  await open(page, '/settings/privacy')
  const dl = page.waitForEvent('download')
  await page.getByTestId('export-data').click()
  const file = await dl
  const json = JSON.parse(await (await import('node:fs/promises')).readFile(await file.path(), 'utf8'))
  expect(json.user.email).toBe(u.email)
  expect(json.projects.map((p: { name: string }) => p.name)).toContain('Plan test')
  await page.getByLabel(/Type your email/).fill(u.email)
  await page.getByTestId('delete-account').click()
  await expect(page).toHaveURL(/\/sign-in/)
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible()
  await page.getByLabel('Email', { exact: true }).fill(u.email)
  await page.getByLabel('Password', { exact: true }).fill(u.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByText(/invalid/i)).toBeVisible()
})
