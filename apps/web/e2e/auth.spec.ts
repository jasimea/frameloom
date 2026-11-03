import { expect, test } from '@playwright/test'
import { open, signUp, uniqueUser } from './helpers'

test('signed-out visitors are sent to sign in', async ({ page }) => {
  await page.goto('/projects')
  await expect(page).toHaveURL(/\/sign-in\?redirect=/)
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})

test('sign up creates a personal workspace and lands on Home', async ({ page }) => {
  const u = await signUp(page)
  await expect(page.getByTestId('workspace-switcher')).toContainText(`${u.name} Studio`)
  await expect(page.getByTestId('user-menu')).toContainText(u.email)
  await expect(page.getByTestId('empty-projects')).toBeVisible()
})

test('sign out, then sign in again, and reject a wrong password', async ({ page }) => {
  const u = await signUp(page)
  await page.getByTestId('user-menu').click()
  await page.getByTestId('sign-out').click()
  await expect(page).toHaveURL(/\/sign-in/)
  await page.locator('html[data-hydrated="true"]').waitFor()

  await page.getByLabel('Email').fill(u.email)
  await page.getByLabel('Password').fill('wrong-password-123')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toBeVisible()

  await page.getByLabel('Password').fill(u.password)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'What are we making today?' })).toBeVisible()
})

test('duplicate email cannot sign up twice', async ({ page }) => {
  const u = await signUp(page)
  await page.getByTestId('user-menu').click()
  await page.getByTestId('sign-out').click()
  await expect(page).toHaveURL(/\/sign-in/)
  await open(page, '/sign-up')
  await page.getByLabel('Full name').fill('Someone Else')
  await page.getByLabel('Work email').fill(u.email)
  await page.getByLabel('Password').fill(uniqueUser().password)
  await page.getByRole('button', { name: 'Create account' }).click()
  await expect(page.getByRole('alert')).toBeVisible()
})
