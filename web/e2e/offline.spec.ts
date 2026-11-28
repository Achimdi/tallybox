import { expect, test, type Locator, type Page } from '@playwright/test'

/**
 * Selling without the internet, in the production build on demo data: the
 * app opens from the service worker, a sale is kept on the phone with its
 * code and receipt, and it is sent once the connection is back.
 */

async function signInAsAda(page: Page) {
  await page.goto('/login/staff')
  await page.getByRole('button', { name: /sunrise-demo \/ ada/ }).click()
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/staff/new-order')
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

test('a phone keeps selling offline, and sends the sale when it reconnects', async ({
  page,
  context,
}) => {
  test.setTimeout(90_000)
  await signInAsAda(page)
  await expect(page.getByRole('button', { name: /Add Biscuits/ })).toBeVisible()
  // The app is cached for offline use once its service worker runs this page.
  await page.evaluate(() => navigator.serviceWorker.ready)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  await context.setOffline(true)
  await expect(page.getByText(/You can keep selling/)).toBeVisible()

  await page.getByRole('button', { name: /Add Biscuits/ }).click()
  const panel = await cart(page)
  await panel.getByRole('radio', { name: 'Cash' }).click()
  await panel.getByRole('checkbox', { name: /Payment received/ }).check()
  await panel.getByRole('button', { name: 'Confirm order' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm order' }).click()

  const heading = page.getByRole('heading', { level: 1, name: /^Sale OFF-.+ kept on this phone$/ })
  await expect(heading).toBeVisible()
  const code = (await heading.textContent())?.match(/OFF-[A-Z0-9]{4}-\d{4,}/)?.[0]
  expect(code).toBeTruthy()

  // The receipt can be made with no connection.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'image', exact: true }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(new RegExp(`receipt-${code}\\.png$`))

  // Still offline, the app opens again and still has the sale.
  await page.goto('/staff/orders')
  await expect(page.getByRole('heading', { name: /Kept on this phone \(1\)/ })).toBeVisible()
  await expect(page.getByText(new RegExp(code!))).toBeVisible()

  // Back online: it is sent and leaves the list.
  await context.setOffline(false)
  await expect(page.getByRole('heading', { name: /Kept on this phone/ })).toBeHidden({
    timeout: 45_000,
  })
  await page.reload()
  await page
    .getByRole('link', { name: /^#\d{4}/ })
    .first()
    .click()
  await expect(page.getByText(`Sold offline as ${code}`)).toBeVisible()
})
