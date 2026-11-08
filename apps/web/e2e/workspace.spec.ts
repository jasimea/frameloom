import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { open, signUp, uniqueUser, verifyEmail } from './helpers'

const fx = (name: string) => join(import.meta.dirname, 'fixtures', name)

type Doc = {
  name: string
  brand: { name: string } | null
  captionStyle: { highlight: string }
  assets: Record<string, { name: string }>
  tracks: { kind: string; name: string; clips: { type: string; name: string; assetId?: string }[] }[]
}
type Win = { __frameloom: { doc: Doc; saveNow: () => Promise<void> } }
const doc = (page: Page) =>
  page.evaluate(() => JSON.parse(JSON.stringify((window as unknown as Win).__frameloom.doc)) as Doc)

async function newProject(page: Page, name: string) {
  await open(page, '/projects?new=true')
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create video' }).click()
  await expect(page).toHaveURL(/\/edit\//)
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  return page.url().split('/edit/')[1]!
}

const card = (page: Page, name: string) => page.getByTestId('project-card').filter({ hasText: name })

test.describe.configure({ mode: 'serial' })

test('projects of videos: search, bulk move, trash, restore and delete forever', async ({ page }) => {
  test.setTimeout(120_000)
  await signUp(page)
  for (const n of ['Alpha reel', 'Beta promo', 'Gamma vlog']) await newProject(page, n)
  await open(page, '/projects')
  await expect(page.getByTestId('project-card')).toHaveCount(3)

  // A project (a group of videos)
  await page.getByTestId('new-folder').click()
  await page.getByLabel('Project name').fill('Client: Acme')
  await page.getByTestId('save-folder').click()
  await expect(page.getByRole('heading', { name: 'Client: Acme' })).toBeVisible()
  await expect(page.getByTestId('empty-projects')).toContainText('No videos in this project yet')

  // Bulk move two videos into it
  await page.getByRole('link', { name: 'All projects' }).click()
  await card(page, 'Alpha reel').hover()
  await page.getByRole('checkbox', { name: 'Select Alpha reel' }).check()
  await page.getByRole('checkbox', { name: 'Select Beta promo' }).check()
  await expect(page.getByTestId('bulk-bar')).toContainText('2 selected')
  await page.getByTestId('bulk-move').click()
  await page.getByRole('menuitem', { name: 'Client: Acme' }).click()
  await expect(page.getByText('Moved to Client: Acme')).toBeVisible()
  await page.getByRole('link', { name: /Client: Acme/ }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(2)

  // Search narrows the list (server-side)
  await page.getByRole('link', { name: 'All projects' }).click()
  await page.getByPlaceholder('Search videos').fill('gam')
  await expect(page.getByTestId('project-card')).toHaveCount(1)
  await expect(card(page, 'Gamma vlog')).toBeVisible()
  await page.getByPlaceholder('Search videos').fill('')

  // List view persists
  await page.getByRole('radio', { name: 'List view' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(3)
  await page.reload()
  await expect(page.getByRole('radio', { name: 'List view' })).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('radio', { name: 'Grid view' }).click()

  // Trash, restore, delete forever
  await page.getByRole('checkbox', { name: 'Select Gamma vlog' }).check()
  await page.getByRole('checkbox', { name: 'Select Beta promo' }).check()
  await page.getByTestId('bulk-trash').click()
  await expect(page.getByTestId('project-card')).toHaveCount(1)
  await page.getByRole('link', { name: 'Trash' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(2)
  await page.getByRole('button', { name: 'More actions for Beta promo' }).click()
  await page.getByRole('menuitem', { name: 'Restore' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(1)
  await page.getByRole('button', { name: 'More actions for Gamma vlog' }).click()
  await page.getByRole('menuitem', { name: 'Delete forever' }).click()
  await page.getByTestId('confirm-purge').click()
  await expect(page.getByTestId('empty-projects')).toContainText('Trash is empty')
  await page.getByRole('link', { name: 'All projects' }).click()
  await expect(page.getByTestId('project-card')).toHaveCount(2)
  await expect(card(page, 'Beta promo')).toContainText('Client: Acme')
})

test('sharing: view-only and edit access, shared media, and no access for others', async ({ browser }) => {
  test.setTimeout(150_000)
  const owner = await (await browser.newContext()).newPage()
  const guest = await (await browser.newContext()).newPage()
  const stranger = await (await browser.newContext()).newPage()
  const g = uniqueUser()
  await signUp(guest, g)
  await verifyEmail(guest, g.email)
  await signUp(stranger)
  await signUp(owner)

  const id = await newProject(owner, 'Shared cut')
  await owner.getByTestId('media-input').setInputFiles(fx('clip-a.mp4'))
  await owner.getByRole('button', { name: 'Add clip-a.mp4 to timeline' }).click()
  await expect(owner.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })

  // Share as view-only
  await open(owner, '/projects')
  await owner.getByRole('button', { name: 'More actions for Shared cut' }).click()
  await owner.getByRole('menuitem', { name: 'Share…' }).click()
  await owner.getByLabel('Email to share with').fill(g.email.toUpperCase())
  await owner.getByRole('combobox', { name: 'Access' }).click()
  await owner.getByRole('option', { name: 'Can view' }).click()
  await owner.getByTestId('share-submit').click()
  await expect(owner.getByTestId('share-list')).toContainText(g.name)
  await expect(owner.getByTestId('share-list')).toContainText('Can view')

  // Guest sees it, opens it, media streams, nothing is saved
  await open(guest, '/shared')
  await expect(guest.getByTestId('project-card')).toContainText('Shared cut')
  await expect(guest.getByTestId('project-card')).toContainText('View only')
  await guest.getByRole('link', { name: 'Open Shared cut' }).click()
  await guest.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await expect(guest.getByTestId('save-state')).toHaveText('View only')
  const media = (await doc(guest)).tracks[0]!.clips[0]!.assetId!
  expect((await guest.request.get(`/api/media/${media}`, { headers: { range: 'bytes=0-99' } })).status()).toBe(206)
  await expect(guest.getByTestId('brand-menu')).toHaveCount(0)

  // A stranger gets neither the project nor its media
  await open(stranger, `/edit/${id}`)
  await expect(stranger.getByText("We couldn't open this video")).toBeVisible()
  expect((await stranger.request.get(`/api/media/${media}`)).status()).toBe(404)

  // Upgrade to edit: guest's changes save to the owner's project
  await owner.getByRole('combobox', { name: `Access for ${g.email}` }).click()
  await owner.getByRole('option', { name: 'Can edit' }).click()
  await expect(owner.getByRole('combobox', { name: `Access for ${g.email}` })).toContainText('Can edit')
  await guest.reload()
  await guest.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await guest.getByRole('button', { name: 'Text', exact: true }).click()
  await guest.getByRole('button', { name: 'Add a heading' }).click()
  await expect(guest.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })
  await open(owner, `/edit/${id}`)
  await owner.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  const d = await doc(owner)
  expect(d.tracks.find((t) => t.kind === 'text')!.clips).toHaveLength(1)
})

test('library: upload, tag, search, reuse in another project, and safe delete', async ({ page }) => {
  test.setTimeout(150_000)
  await signUp(page)
  await open(page, '/library')
  await expect(page.getByTestId('empty-library')).toBeVisible()
  await page.getByTestId('library-input').setInputFiles([fx('clip-b.mp4'), fx('tone.m4a'), fx('still.png')])
  await expect(page.getByTestId('library-card')).toHaveCount(3, { timeout: 30_000 })

  // Tag and search
  await page.getByRole('button', { name: 'Open clip-b.mp4' }).click()
  await page.getByLabel('Tags').fill('B-Roll')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByTestId('asset-tags')).toContainText('b-roll')
  await page.keyboard.press('Escape')
  await page.getByPlaceholder('Search names and tags').fill('b-ro')
  await expect(page.getByTestId('library-card')).toHaveCount(1)
  await page.getByPlaceholder('Search names and tags').fill('')
  await page.getByRole('tab', { name: 'Audio' }).click()
  await expect(page.getByTestId('library-card')).toHaveCount(1)
  await page.getByRole('tab', { name: 'All media' }).click()

  // Reuse in a project from the editor
  await newProject(page, 'Library user')
  await page.getByTestId('from-library').click()
  await page.getByRole('button', { name: 'Choose clip-b.mp4' }).click()
  await expect(page.getByTestId('track-video').getByTestId('clip')).toHaveCount(1)
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })

  // Usage shows up, and delete is refused while used
  await open(page, '/library')
  await expect(page.getByTestId('library-card').filter({ hasText: 'clip-b.mp4' })).toContainText('Used in 1')
  await page.getByRole('button', { name: 'Open clip-b.mp4' }).click()
  await expect(page.getByTestId('asset-usage')).toContainText('Library user')
  await page.getByTestId('delete-asset').click()
  await expect(page.getByText(/Used in 1 project: Library user/)).toBeVisible()
  await page.keyboard.press('Escape')

  // An unused one deletes
  await page.getByRole('button', { name: 'Open tone.m4a' }).click()
  await page.getByTestId('delete-asset').click()
  await expect(page.getByTestId('library-card')).toHaveCount(2)
})

test('templates and brand kits', async ({ page }) => {
  test.setTimeout(150_000)
  await signUp(page)

  // Built-in template -> project with its layout
  await open(page, '/templates')
  await expect(page.getByTestId('template-card')).toHaveCount(6)
  const promo = page.getByTestId('template-card').filter({ hasText: 'Product promo' })
  await promo.hover()
  await promo.getByRole('button', { name: 'Use template' }).click()
  await expect(page).toHaveURL(/\/edit\//)
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  let d = await doc(page)
  expect(d.name).toBe('Product promo')
  expect(d.tracks.find((t) => t.kind === 'text')!.clips.length).toBe(5)
  expect(d.tracks.some((t) => t.clips.some((c) => c.type === 'sticker'))).toBe(true)

  // Save it as a team template, then start from that
  await open(page, '/projects')
  await page.getByRole('button', { name: 'More actions for Product promo' }).click()
  await page.getByRole('menuitem', { name: 'Save as template' }).click()
  await page.getByLabel('Template name').fill('Acme launch')
  await page.getByTestId('save-template').click()
  await open(page, '/templates')
  await page.getByRole('tab', { name: /Your team/ }).click()
  const team = page.getByTestId('template-card').filter({ hasText: 'Acme launch' })
  await team.hover()
  await team.getByRole('button', { name: 'Use template' }).click()
  await expect(page).toHaveURL(/\/edit\//)
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  expect((await doc(page)).name).toBe('Acme launch')
  const editorUrl = new URL(page.url()).pathname

  // Brand kit imported from a (test) website, then applied in the editor
  await open(page, '/brand')
  await page.getByTestId('import-website').click()
  await page.getByLabel('Website address').fill('http://localhost:3000/api/dev/brand-site/')
  await page.getByTestId('run-import').click()
  await expect(page.getByText(/Imported Acme Rockets: \d colours and the logo/)).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('kit-colors').locator('span[title="#7c3aed"]')).toBeVisible()
  await page.getByRole('combobox', { name: 'Heading font' }).click()
  await page.getByRole('option', { name: 'Impact' }).click()
  await page.getByTestId('save-brand-kit').click()
  await expect(page.getByTestId('brand-kit-card')).toContainText('Impact')

  await open(page, editorUrl)
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  await page.getByTestId('brand-menu').click()
  await page.getByRole('menuitem', { name: /Acme Rockets/ }).click()
  await expect(page.getByText(/Applied Acme Rockets: caption style, fonts on \d+ texts?, logo watermark/)).toBeVisible()
  d = await doc(page)
  expect(d.brand?.name).toBe('Acme Rockets')
  expect(d.captionStyle.highlight).toBe('#7c3aed')
  expect(d.tracks.find((t) => t.name === 'Watermark')!.clips).toHaveLength(1)
  expect(Object.values(d.assets).some((a) => /logo/.test(a.name))).toBe(true)
  await expect(page.getByTestId('save-state')).toHaveText(/Saved/, { timeout: 30_000 })

  // A project with that brand kit: new videos made inside it start with the brand.
  await open(page, '/projects')
  await page.getByTestId('new-folder').click()
  await page.getByLabel('Project name').fill('HR Organization')
  await page.getByRole('combobox', { name: 'Brand kit' }).click()
  await page.getByRole('option', { name: 'Acme Rockets' }).click()
  await page.getByTestId('save-folder').click()
  await expect(page.getByRole('heading', { name: 'HR Organization' })).toBeVisible()
  await expect(page.getByText('Brand kit: Acme Rockets')).toBeVisible()

  await page.getByTestId('new-project').click()
  await page.getByTestId('new-blank-video').click()
  await page.getByLabel('Name').fill('Onboarding welcome')
  await page.getByRole('button', { name: 'Create video' }).click()
  await expect(page).toHaveURL(/\/edit\//)
  await page.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  d = await doc(page)
  expect(d.brand?.name).toBe('Acme Rockets')
  expect(d.captionStyle.highlight).toBe('#7c3aed')
  // The logo watermark is remembered and appears once the video has something to cover.
  expect((d.brand as { logo?: unknown } | null)?.logo).toBeTruthy()
  await expect(page.getByTestId('breadcrumb-project')).toHaveText('HR Organization')

  // The AI tools open inside the project with its brand kit chosen.
  await page.getByTestId('breadcrumb-project').click()
  await expect(page.getByTestId('project-card').filter({ hasText: 'Onboarding welcome' })).toBeVisible()
  await page.getByTestId('new-project').click()
  await page.getByTestId('new-script-video').click()
  await expect(page.getByTestId('in-project')).toContainText('HR Organization')
  await expect(page.getByTestId('in-project')).toContainText('Brand kit: Acme Rockets')
})
