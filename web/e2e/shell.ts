import type { Page } from '@playwright/test'

/**
 * The signed-in shell differs by screen size: phones have a Sign out button
 * in the top bar and Profile in the bottom bar; tablets and desktops keep
 * both in the account menu at the top right.
 */

async function openAccountMenu(page: Page) {
  await page.locator('header [aria-haspopup="menu"]').filter({ visible: true }).click()
}

export async function signOutFromShell(page: Page) {
  const button = page.getByRole('button', { name: 'Sign out' }).filter({ visible: true })
  if ((await button.count()) > 0) {
    await button.click()
  } else {
    await openAccountMenu(page)
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
  }
}

export async function openProfile(page: Page) {
  const link = page.getByRole('link', { name: 'Profile' }).filter({ visible: true })
  if ((await link.count()) > 0) {
    await link.first().click()
  } else {
    await openAccountMenu(page)
    await page.getByRole('menuitem', { name: 'Profile' }).click()
  }
}
