import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/**
 * Automated WCAG 2.1 A and AA checks for held orders on New order, the owner
 * reset-link page, staff management, and the privacy and support pages.
 */

async function expectAccessible(page: Page) {
  // Firefox, as Playwright drives it, can crash while axe runs (every time once
  // a test has typed into the page), so Chrome and WebKit run these checks.
  if (page.context().browser()?.browserType().name() === 'firefox') return
  // Check the page as people see it: after the fade-in has finished.
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  )
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    // A receipt watermark is faint on purpose: pure decoration, hidden from
    // screen readers, which WCAG 1.4.3 exempts from contrast.
    .exclude('[data-testid="receipt-watermark"]')
    .analyze()
  expect(
    results.violations.map(
      (violation) =>
        `${violation.id}: ${violation.nodes.map((node) => node.target.join(' ')).join(', ')}`,
    ),
  ).toEqual([])
}

test('held orders, opened from New order, pass automated accessibility checks', async ({
  page,
}) => {
  await page.goto('/login/staff')
  await page.getByRole('button', { name: /sunrise-demo \/ ada/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/staff/new-order')

  await page.getByRole('button', { name: /^Held orders/ }).click()
  const sheet = page.getByRole('dialog', { name: 'Held orders' })
  await expect(sheet.getByRole('button', { name: 'Resume' }).first()).toBeVisible()
  await expectAccessible(page)

  // Resume puts the hold in the cart and closes the sheet.
  await sheet.getByRole('button', { name: 'Resume' }).first().click()
  await expect(sheet).toBeHidden()
})

test('the reset-link page passes automated accessibility checks in each state', async ({
  page,
}) => {
  await page.goto('/reset-password?token=pretend')
  await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible()
  await expectAccessible(page)

  // Demo links are pretend, so continuing says the link has expired.
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('This link has expired')).toBeVisible()
  await expectAccessible(page)
})

test('staff management passes automated accessibility checks', async ({ page }) => {
  await page.goto('/login/owner')
  await page.getByRole('button', { name: /Owner, Sunrise Pharmacy/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/owner/dashboard')

  await page.goto('/owner/staff')
  await page.getByRole('link', { name: /Ada Eze/ }).click()
  await expect(page.getByRole('button', { name: 'Set new password' })).toBeVisible()
  await expectAccessible(page)
})

test('the privacy and support pages pass automated accessibility checks', async ({ page }) => {
  await page.goto('/privacy')
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible()
  await expectAccessible(page)

  await page.goto('/support')
  await expect(page.getByRole('heading', { level: 1, name: 'Help and support' })).toBeVisible()
  await expectAccessible(page)
})
