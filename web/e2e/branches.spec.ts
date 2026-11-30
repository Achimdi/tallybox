import { expect, test, type Locator, type Page } from '@playwright/test'

/**
 * Branches in the production build, on demo data: Sunrise Pharmacy has a main
 * branch and Lekki, each with its own stock and sales.
 */

async function signIn(page: Page, account: RegExp) {
  await page.goto('/login/owner')
  await page.getByRole('button', { name: account }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).not.toHaveURL(/\/login\//)
}

/** The cart: a sheet on phones, a side panel on wider screens. */
async function cart(page: Page): Promise<Locator> {
  const bar = page.getByRole('button', { name: /View cart/ })
  const panel = page.getByRole('complementary', { name: 'Cart and payment' })
  await expect(bar.or(panel)).toBeVisible()
  if (await bar.isVisible()) {
    await bar.click()
    return page.getByRole('dialog', { name: 'Cart' })
  }
  return panel
}

/** The stock an item card on New order shows, like "20 in stock". */
async function stockOn(page: Page, name: string) {
  const card = page.getByRole('button', { name: new RegExp(`^Add ${name}`) })
  return (await card.innerText())
    .match(/(\d+) in stock|Low: (\d+) left/)
    ?.slice(1)
    .find(Boolean)
}

test('the owner sells at Lekki, and only Lekki’s stock goes down', async ({ page }) => {
  await signIn(page, /Owner, Sunrise Pharmacy/)
  await expect(page).toHaveURL('/owner/dashboard')
  await expect(page.getByRole('heading', { name: 'Branches today' })).toBeVisible()

  await page.goto('/owner/new-order')
  await page.getByLabel('Selling at').selectOption({ label: 'Main branch (main)' })
  const atMain = await stockOn(page, 'Bar soap')
  await page.getByLabel('Selling at').selectOption({ label: 'Lekki' })
  const atLekki = Number(await stockOn(page, 'Bar soap'))

  await page.getByRole('button', { name: /^Add Bar soap/ }).click()
  const panel = await cart(page)
  await panel.getByRole('radio', { name: 'Cash' }).click()
  await panel.getByRole('checkbox', { name: /Payment received/ }).check()
  await panel.getByRole('button', { name: 'Confirm order' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm order' }).click()
  await expect(page.getByRole('heading', { name: /Order #\d{4} confirmed/ })).toBeVisible()

  await page.goto('/owner/new-order')
  await expect(page.getByLabel('Selling at')).toHaveValue('branch-biz-sunrise-lekki')
  expect(Number(await stockOn(page, 'Bar soap'))).toBe(atLekki - 1)
  await page.getByLabel('Selling at').selectOption({ label: 'Main branch (main)' })
  expect(await stockOn(page, 'Bar soap')).toBe(atMain)

  // The dashboard shows Lekki's sale under Lekki.
  await page.goto('/owner/dashboard')
  await page.getByLabel('Branch', { exact: true }).selectOption({ label: 'Lekki' })
  await expect(page.getByText('Low on stock at Lekki')).toBeVisible()
})

test('the developer switches branches on, and the owner adds one', async ({ context }) => {
  const developer = await context.newPage()
  await signIn(developer, /Developer/)
  await developer.goto('/admin/businesses/biz-green-leaf')
  await developer.getByText('Allow more than one branch').click()
  await developer.getByLabel('Most open branches').fill('2')
  await developer.getByRole('button', { name: 'Save branch settings' }).click()
  await expect(developer.getByText('Branches on: up to 2 open').first()).toBeVisible()

  // The same browser's data: the owner of Green Leaf, in another tab.
  const owner = await context.newPage()
  await signIn(owner, /Owner, Green Leaf/)
  await owner.goto('/owner/more')
  await owner
    .getByRole('main')
    .getByRole('link', { name: /Branches/ })
    .click()
  await owner.getByRole('link', { name: 'Add branch' }).click()
  await owner.getByLabel(/^Name/).fill('Ikeja Mall')
  await expect(owner.getByLabel(/^Short code/)).toHaveValue('ikeja-mall')
  await owner.getByRole('button', { name: 'Add branch' }).click()
  await expect(owner.getByRole('heading', { level: 1, name: 'Ikeja Mall' })).toBeVisible()

  await owner.getByRole('main').getByRole('link', { name: 'Branches' }).click()
  await expect(owner.getByText('2 of 2 open branches')).toBeVisible()
  await expect(owner.getByRole('link', { name: 'Add branch' })).toHaveCount(0)
})

test('the Lekki manager runs Lekki: its sales, and a void', async ({ page }) => {
  await page.goto('/login/staff')
  await page.getByRole('button', { name: /sunrise-demo \/ kemi/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/owner/dashboard')
  await expect(page.getByText(/Today · Lekki|· Lekki/).first()).toBeVisible()

  await page.goto('/owner/orders')
  await page
    .getByRole('main')
    .getByRole('link', { name: /^#\d{4}/ })
    .first()
    .click()
  await expect(page.getByText('Lekki', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Void order' }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByLabel(/^Reason/).fill('Entered twice by mistake')
  await dialog.getByRole('button', { name: 'Void order' }).click()
  await expect(page.getByText('Entered twice by mistake')).toBeVisible()

  // Business settings are the owner's.
  await page.goto('/owner/settings')
  await expect(page.getByRole('heading', { name: "You don't have access to this" })).toBeVisible()
})
