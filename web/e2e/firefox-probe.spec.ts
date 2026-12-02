import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/**
 * Firefox crashes while axe checks the New transfer form once a quantity has
 * been typed (and focus is still in that box). Each probe changes one thing,
 * to find what sets it off.
 */

test.skip(
  ({ browserName }) => browserName !== 'firefox' && !process.env.PROBE_ANY_BROWSER,
  'Firefox only',
)
test.describe.configure({ retries: 0 })

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']

/** Every rule those tags run (axe-core 4.14), split into groups. */
const ALL_RULES = `area-alt aria-allowed-attr aria-braille-equivalent aria-command-name
aria-conditional-attr aria-deprecated-role aria-hidden-body aria-hidden-focus aria-input-field-name
aria-meter-name aria-progressbar-name aria-prohibited-attr aria-required-attr aria-required-children
aria-required-parent aria-roledescription aria-roles aria-tab-name aria-toggle-field-name
aria-tooltip-name aria-valid-attr-value aria-valid-attr audio-caption autocomplete-valid
avoid-inline-spacing blink button-name bypass color-contrast css-orientation-lock definition-list
dlitem document-title duplicate-id-aria form-field-multiple-labels frame-focusable-content
frame-title-unique frame-title html-has-lang html-lang-valid html-xml-lang-mismatch image-alt
input-button-name input-image-alt label-content-name-mismatch label link-in-text-block link-name
list listitem marquee meta-refresh meta-viewport nested-interactive no-autoplay-audio object-alt
p-as-heading role-img-alt scrollable-region-focusable select-name server-side-image-map
summary-name svg-img-alt table-fake-caption td-has-header td-headers-attr th-has-data-cells
valid-lang video-caption`.split(/\s+/)

const STYLESHEETS = ['css-orientation-lock']
const LAYOUT = [
  'scrollable-region-focusable',
  'link-in-text-block',
  'avoid-inline-spacing',
  'p-as-heading',
  'label-content-name-mismatch',
  'nested-interactive',
  'aria-hidden-focus',
  'frame-focusable-content',
]
const NAMES = [
  'label',
  'button-name',
  'input-button-name',
  'select-name',
  'link-name',
  'aria-input-field-name',
  'aria-command-name',
  'aria-toggle-field-name',
  'form-field-multiple-labels',
  'autocomplete-valid',
  'summary-name',
  'svg-img-alt',
  'role-img-alt',
  'image-alt',
  'input-image-alt',
  'area-alt',
  'object-alt',
  'aria-meter-name',
  'aria-progressbar-name',
  'aria-tooltip-name',
  'aria-tab-name',
]
const REST = ALL_RULES.filter(
  (rule) => rule !== 'color-contrast' && ![...STYLESHEETS, ...LAYOUT, ...NAMES].includes(rule),
)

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

/** Scans with the usual tags; with `only`, every other rule is switched off. */
async function scan(page: Page, only?: string[]) {
  await settle(page)
  let axe = new AxeBuilder({ page }).withTags(TAGS)
  if (only) axe = axe.disableRules(ALL_RULES.filter((rule) => !only.includes(rule)))
  const results = await axe.analyze()
  expect(results.violations.map((violation) => violation.id)).toEqual([])
}

/** The New transfer form with Antacid tablets on it, 5 typed, focus left in Quantity. */
async function formWithQuantity(page: Page) {
  await signInOwner(page)
  await page.goto('/owner/transfers/new')
  await page.getByRole('button', { name: 'Add item' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Antacid tablets/ })
    .click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByLabel('Quantity').fill('5')
}

test('1: baseline, every rule but colour contrast', async ({ page }) => {
  await formWithQuantity(page)
  await scan(
    page,
    ALL_RULES.filter((rule) => rule !== 'color-contrast'),
  )
})

test('2: focus moved out of the box first', async ({ page }) => {
  await formWithQuantity(page)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await scan(page)
})

test.describe('without a service worker', () => {
  test.use({ serviceWorkers: 'block' })
  test('3: no service worker, every rule', async ({ page }) => {
    await formWithQuantity(page)
    await scan(page)
  })
})

test('4: stylesheet rule only', async ({ page }) => {
  await formWithQuantity(page)
  await scan(page, STYLESHEETS)
})

test('5: layout rules only', async ({ page }) => {
  await formWithQuantity(page)
  await scan(page, LAYOUT)
})

test('6: name and label rules only', async ({ page }) => {
  await formWithQuantity(page)
  await scan(page, NAMES)
})

test('7: the remaining rules only', async ({ page }) => {
  await formWithQuantity(page)
  await scan(page, REST)
})

test('8: another form, focus left in a filled box', async ({ page }) => {
  await signInOwner(page)
  await page.goto('/owner/items/new')
  await page.getByLabel(/^Name/).fill('Probe item')
  await scan(page)
})

test('9: service worker facts (fails on purpose, to report them)', async ({ page }) => {
  // Every 250 ms, note what changed: the controller, the registration's
  // workers, and whether the "New version available" card is showing. Kept in
  // session storage so the notes survive page loads.
  await page.addInitScript(() => {
    const key = 'probe.sw'
    const notes = (): string[] => JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[]
    const start = performance.now()
    const note = (text: string) =>
      sessionStorage.setItem(
        key,
        JSON.stringify([
          ...notes(),
          `${location.pathname} +${Math.round(performance.now() - start)}ms ${text}`,
        ]),
      )
    if (!('serviceWorker' in navigator)) {
      note('no service worker support')
      return
    }
    navigator.serviceWorker.addEventListener('controllerchange', () => note('controllerchange'))
    let last = ''
    const look = async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      const state = [
        `controller=${navigator.serviceWorker.controller?.state ?? '-'}`,
        `installing=${registration?.installing?.state ?? '-'}`,
        `waiting=${registration?.waiting?.state ?? '-'}`,
        `active=${registration?.active?.state ?? '-'}`,
        `card=${document.body?.textContent?.includes('New version available') ? 'yes' : 'no'}`,
      ].join(' ')
      if (state !== last) note(state)
      last = state
    }
    void look()
    window.setInterval(() => void look(), 250)
  })
  await formWithQuantity(page)
  await settle(page)
  await page.waitForTimeout(3000)
  const notes = await page.evaluate(() => sessionStorage.getItem('probe.sw') ?? '[]')
  throw new Error(`Service worker facts:\n${(JSON.parse(notes) as string[]).join('\n')}`)
})
