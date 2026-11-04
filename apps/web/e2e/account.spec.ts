import { type Browser, expect, test } from '@playwright/test'
import { lastEmail, open, signUp, uniqueUser, verifyEmail } from './helpers'

type Win = { __frameloom: { doc: { id: string } } }
const newPage = async (browser: Browser) => (await browser.newContext()).newPage()

test('new accounts confirm their email from the link we send', async ({ page }) => {
  const u = await signUp(page)
  await expect(page.getByTestId('verify-email-banner')).toContainText(u.email)
  await lastEmail(page, u.email, 'Confirm your email for Frameloom')
  await verifyEmail(page, u.email)
  await open(page, '/')
  await expect(page.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
  await expect(page.getByTestId('verify-email-banner')).toHaveCount(0)
})

test('forgot password: email link, new password, old one stops working, link works once', async ({ page, browser }) => {
  const u = await signUp(page)
  const other = await newPage(browser)
  await open(other, '/sign-in')
  await other.getByRole('link', { name: 'Forgot password?' }).click()
  await expect(other.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
  await other.getByLabel('Email').fill(u.email)
  await other.getByRole('button', { name: 'Send reset link' }).click()
  await expect(other.getByTestId('reset-sent')).toContainText(u.email)

  // Unknown addresses get the same answer (no account discovery).
  await open(other, '/forgot-password')
  await other.getByLabel('Email').fill('nobody-here@example.com')
  await other.getByRole('button', { name: 'Send reset link' }).click()
  await expect(other.getByTestId('reset-sent')).toBeVisible()

  const mail = await lastEmail(page, u.email, 'Reset your Frameloom password')
  await other.goto(mail.link!)
  await expect(other).toHaveURL(/\/reset-password\?token=/)
  await other.locator('html[data-hydrated="true"]').waitFor()
  await other.getByLabel('New password').fill('a-brand-new-passphrase')
  await other.getByLabel('Type it again').fill('a-brand-new-passphrase')
  await other.getByRole('button', { name: 'Save new password' }).click()
  await expect(other).toHaveURL(/\/sign-in/)

  // Other sessions were signed out.
  await page.reload()
  await expect(page).toHaveURL(/\/(sign-in|welcome)/)

  await other.getByLabel('Email').fill(u.email)
  await other.getByLabel('Password', { exact: true }).fill(u.password)
  await other.getByRole('button', { name: 'Sign in' }).click()
  await expect(other.getByRole('alert')).toBeVisible()
  await other.getByLabel('Password', { exact: true }).fill('a-brand-new-passphrase')
  await other.getByRole('button', { name: 'Sign in' }).click()
  await expect(other.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()

  await other.goto(mail.link!)
  await expect(other.getByTestId('reset-invalid')).toBeVisible()
})

test('a project shared with an email stays private until that email is verified', async ({ browser }) => {
  const owner = await newPage(browser)
  await signUp(owner)
  await open(owner, '/projects?new=true')
  await owner.getByLabel('Name').fill('Client cut')
  await owner.getByRole('button', { name: 'Create project' }).click()
  await owner.waitForFunction(() => !!(window as unknown as Win).__frameloom)
  const id = await owner.evaluate(() => (window as unknown as Win).__frameloom.doc.id)
  const client = uniqueUser()
  await open(owner, '/projects')
  await owner.getByRole('button', { name: 'More actions for Client cut' }).click()
  await owner.getByRole('menuitem', { name: 'Share…' }).click()
  await owner.getByLabel('Email to share with').fill(client.email)
  await owner.getByTestId('share-submit').click()
  await expect(owner.getByTestId('share-list')).toContainText(client.email)

  // Someone signs up with that address but never proves they own it: nothing is visible.
  const impostor = await newPage(browser)
  await signUp(impostor, client)
  await open(impostor, `/edit/${id}`)
  await expect(impostor.getByText("We couldn't open this project")).toBeVisible()
  await open(impostor, '/shared')
  await expect(impostor.getByText('Client cut')).toHaveCount(0)

  // Once the address is confirmed, the share works.
  await verifyEmail(impostor, client.email)
  await open(impostor, `/edit/${id}`)
  await impostor.waitForFunction(() => !!(window as unknown as Win).__frameloom)
})
