import { expect, type Page } from '@playwright/test'

/** Navigate and wait until React has hydrated, so clicks hit live handlers. */
export async function open(page: Page, path: string) {
  await page.goto(path)
  await page.locator('html[data-hydrated="true"]').waitFor()
}

export function uniqueUser() {
  const id = `${Date.now()}${Math.floor(Math.random() * 1e4)}`
  return { name: `Sam Lee ${id.slice(-4)}`, email: `sam.${id}@example.com`, password: 'correct-horse-battery' }
}

export async function signUp(page: Page, u = uniqueUser()) {
  await open(page, '/sign-up')
  await page.getByLabel('Full name').fill(u.name)
  await page.getByLabel('Work email').fill(u.email)
  await page.getByLabel('Password').fill(u.password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
  return u
}

/** Newest email sent to an address on a test server (ALLOW_AI_MOCK=1), with its first link. */
export async function lastEmail(page: Page, email: string, subject?: string) {
  let msg: { subject: string; text: string; link: string | null; count: number } | null = null
  await expect
    .poll(async () => {
      msg = await (await page.request.get(`/api/dev/outbox?email=${encodeURIComponent(email)}`)).json()
      return !!msg?.link && (!subject || msg.subject === subject)
    })
    .toBe(true)
  return msg!
}

/** Open the confirmation link from the sign-up email. */
export async function verifyEmail(page: Page, email: string) {
  const m = await lastEmail(page, email, 'Confirm your email for Frameloom')
  await page.goto(m.link!)
  await page.locator('html[data-hydrated="true"]').waitFor()
}
