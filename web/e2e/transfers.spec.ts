import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/**
 * Stock transfers in the production build, on demo data: Sunrise Pharmacy
 * sends stock from its main branch to Lekki, where Kemi (who manages Lekki)
 * counts what arrived.
 */

async function signInOwner(page: Page) {
  await page.goto('/login/owner')
  await page.getByRole('button', { name: /Owner, Sunrise Pharmacy/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/owner/dashboard')
}

async function signInKemi(page: Page) {
  await page.goto('/login/staff')
  await page.getByRole('button', { name: /sunrise-demo \/ kemi/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).not.toHaveURL(/\/login\//)
}

/**
 * Checks the page as people see it: after the fade-in (and any toast) has
 * finished. Firefox, as Playwright drives it, crashes while axe checks a page
 * with text boxes the test has typed into (on any form, not only these), so
 * those checks run in the other browsers only.
 */
async function expectAccessible(page: Page, { typedIn = false } = {}) {
  if (typedIn && page.context().browser()?.browserType().name() === 'firefox') return
  await page.waitForTimeout(600)
  await page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running'),
  )
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
}

/** The stock the Items list shows for an item at a branch ("22 in stock", "Low: 4 left"). */
async function stockAt(page: Page, branch: string, item: string) {
  await page.goto('/owner/items')
  await page.getByLabel('Stock at').selectOption({ label: branch })
  const main = page.getByRole('main')
  // A table row on wider screens; a list row (one link) on phones.
  const wide = (page.viewportSize()?.width ?? 0) >= 768
  const row = wide
    ? main.getByRole('row', { name: new RegExp(item) }).first()
    : main.getByRole('link', { name: new RegExp(item) }).first()
  await expect(row).toBeVisible()
  const text = await row.innerText()
  if (/Out of stock/.test(text)) return 0
  return Number(
    text
      .match(/(\d+) in stock|Low: (\d+) left/)
      ?.slice(1)
      .find(Boolean),
  )
}

test('stock leaves one branch when sent and reaches the other when received', async ({
  page,
  context,
}) => {
  // Two people, several stock checks and accessibility scans: longer than most.
  test.setTimeout(90_000)
  await signInOwner(page)
  const before = await stockAt(page, 'Main branch (main)', 'Antacid tablets')
  const lekkiBefore = await stockAt(page, 'Lekki', 'Antacid tablets')

  await page.goto('/owner/transfers')
  await expect(page.getByRole('heading', { name: 'Nothing on its way' })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('main').getByRole('link', { name: 'New transfer' }).first().click()
  // The form starts from the branch being worked in; say which way it goes.
  await page.getByLabel('Send from').selectOption({ label: 'Main branch' })
  await page.getByLabel('Send to').selectOption({ label: 'Lekki' })
  await page.getByRole('button', { name: 'Add item' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Antacid tablets/ })
    .click()
  await page.getByLabel('Quantity').fill('5')
  await page.getByLabel(/^Note/).fill('Weekend top-up')
  await expectAccessible(page, { typedIn: true })
  await page.getByRole('button', { name: 'Start transfer' }).click()

  await expect(page.getByRole('heading', { name: /Transfer TR-\d{4}/ })).toBeVisible()
  await expect(page.getByText('Pending', { exact: true })).toBeVisible()
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Send transfer' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Send transfer' }).click()
  await expect(page.getByText('In transit', { exact: true })).toBeVisible()
  const transferUrl = page.url()
  expect(await stockAt(page, 'Main branch (main)', 'Antacid tablets')).toBe(before - 5)
  expect(await stockAt(page, 'Lekki', 'Antacid tablets')).toBe(lekkiBefore)

  // Kemi, at Lekki, receives it one short, and says why.
  const lekki = await context.newPage()
  await signInKemi(lekki)
  await lekki.goto(transferUrl)
  await lekki.getByLabel('Arrived: Antacid tablets').fill('4')
  await lekki.getByRole('button', { name: 'Confirm receipt' }).click()
  await expect(lekki.getByText('Say what happened to the missing ones.')).toBeVisible()
  await lekki.getByLabel(/^What happened to the missing ones/).fill('One box was crushed')
  await expectAccessible(lekki, { typedIn: true })
  await lekki.getByRole('button', { name: 'Confirm receipt' }).click()
  await lekki.getByRole('alertdialog').getByRole('button', { name: 'Confirm receipt' }).click()
  await expect(lekki.getByText('Received', { exact: true }).first()).toBeVisible()
  await expect(lekki.getByText('1 did not arrive')).toBeVisible()
  await expectAccessible(lekki)

  expect(await stockAt(page, 'Lekki', 'Antacid tablets')).toBe(lekkiBefore + 4)
  // The ledger names the transfer on both sides.
  await page.goto('/owner/ledger')
  await expect(page.getByText(/transfer\sTR-\d{4}/).first()).toBeVisible()
})

test('a pending transfer can be cancelled, and moves nothing', async ({ page }) => {
  await signInOwner(page)
  const before = await stockAt(page, 'Main branch (main)', 'Bar soap')
  await page.goto('/owner/transfers/new')
  await page.getByRole('button', { name: 'Add item' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Bar soap/ })
    .click()
  await page.getByLabel('Quantity').fill('2')
  await page.getByRole('button', { name: 'Start transfer' }).click()
  await page.getByRole('button', { name: 'Cancel transfer' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel transfer' }).click()
  await expect(page.getByText('Cancelled', { exact: true }).first()).toBeVisible()
  expect(await stockAt(page, 'Main branch (main)', 'Bar soap')).toBe(before)
})
