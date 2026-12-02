import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/**
 * Firefox crashes while axe checks the New transfer form once an item is on
 * it. Each probe stops at a different point, to find what sets it off.
 */

test.skip(({ browserName }) => browserName !== 'firefox', 'Firefox only')
test.describe.configure({ retries: 0 })

async function signInOwner(page: Page) {
  await page.goto('/login/owner')
  await page.getByRole('button', { name: /Owner, Sunrise Pharmacy/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/owner/dashboard')
}

async function settle(page: Page) {
  await page.waitForTimeout(600)
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  )
}

async function scan(page: Page, builder?: (axe: AxeBuilder) => AxeBuilder) {
  await settle(page)
  const base = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
  const results = await (builder ? builder(base) : base).analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
}

async function openForm(page: Page) {
  await signInOwner(page)
  await page.goto('/owner/transfers/new')
  await expect(page.getByRole('button', { name: 'Add item' })).toBeVisible()
}

async function addAntacid(page: Page) {
  await page.getByRole('button', { name: 'Add item' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Antacid tablets/ })
    .click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('A: empty form', async ({ page }) => {
  await openForm(page)
  await scan(page)
})

test('B: picker opened and closed', async ({ page }) => {
  await openForm(page)
  await page.getByRole('button', { name: 'Add item' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await scan(page)
})

test('C: one item, no quantity', async ({ page }) => {
  await openForm(page)
  await addAntacid(page)
  await scan(page)
})

test('D: one item, quantity and note', async ({ page }) => {
  await openForm(page)
  await addAntacid(page)
  await page.getByLabel('Quantity').fill('5')
  await page.getByLabel(/^Note/).fill('Weekend top-up')
  await scan(page)
})

test('E: one item, colour contrast only', async ({ page }) => {
  await openForm(page)
  await addAntacid(page)
  await page.getByLabel('Quantity').fill('5')
  await scan(page, (axe) => axe.withRules(['color-contrast']))
})

test('F: one item, everything but colour contrast', async ({ page }) => {
  await openForm(page)
  await addAntacid(page)
  await page.getByLabel('Quantity').fill('5')
  await scan(page, (axe) => axe.disableRules(['color-contrast']))
})

test('G: one item, no scan, saved', async ({ page }) => {
  await openForm(page)
  await addAntacid(page)
  await page.getByLabel('Quantity').fill('5')
  await settle(page)
  await page.getByRole('button', { name: 'Start transfer' }).click()
  await expect(page.getByRole('heading', { name: /Transfer TR-\d{4}/ })).toBeVisible()
})

test('H: saved transfer page scanned', async ({ page }) => {
  // The next page the full test checks, reached without scanning the form.
  await openForm(page)
  await addAntacid(page)
  await page.getByLabel('Quantity').fill('5')
  await page.getByRole('button', { name: 'Start transfer' }).click()
  await expect(page.getByRole('heading', { name: /Transfer TR-\d{4}/ })).toBeVisible()
  await scan(page)
})
