// Turns the JSON report of an end-to-end run into GitHub annotations: one per
// failed test, with its last attempt's error and what the page showed then.
// Annotations can be read without signing in to GitHub, and GitHub keeps only
// the first ten of each step, so the reporter's own (one per attempt) can hide
// later failures. Given the browsers' own output too, it adds one annotation
// with any lines about a browser crashing.
//
//   node e2e/report-failures.mjs test-results/e2e-results.json [browser.log]

import { readFile } from 'node:fs/promises'

const MAX_ANNOTATIONS = 9
const MAX_ERROR_LINES = 30
const MAX_PAGE_LINES = 60
const MAX_CRASH_LINES = 30

const [reportPath, browserLogPath] = process.argv.slice(2)
const report = JSON.parse(await readFile(reportPath, 'utf8'))

/** Colour codes from the terminal reporter make the text unreadable on GitHub. */
const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '')
const escapeData = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C')
const firstLines = (text, count) => text.split('\n').slice(0, count).join('\n')

/**
 * The page as Playwright saw it when the test failed (its accessibility
 * snapshot), without the navigation, which is the same on every page.
 */
async function pageAtFailure(result) {
  const context = result?.attachments?.find((attachment) => attachment.name === 'error-context')
  if (!context?.path) return null
  let text
  try {
    text = await readFile(context.path, 'utf8')
  } catch {
    return null
  }
  const start = text.indexOf('# Page snapshot')
  if (start === -1) return null
  const lines = text
    .slice(start)
    .split('\n')
    .filter((line) => line.trim().startsWith('- '))
  const kept = []
  let skipDeeperThan = null
  for (const line of lines) {
    const indent = line.length - line.trimStart().length
    if (skipDeeperThan !== null && indent > skipDeeperThan) continue
    skipDeeperThan = null
    if (/^- navigation\b/.test(line.trim())) {
      skipDeeperThan = indent
      continue
    }
    kept.push(line)
  }
  return firstLines(kept.join('\n'), MAX_PAGE_LINES)
}

/** Lines of browser output about a crash. */
function crashLinesOf(text) {
  return plain(text)
    .split('\n')
    .filter((line) =>
      /crash|abort|assert|out of memory|\boom\b|sigsegv|sigkill|sigabrt|killed|channel error/i.test(
        line,
      ),
    )
}

const failures = []
async function collect(suite, titles) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      if (test.status !== 'unexpected') continue
      const last = test.results?.at(-1)
      // A timeout's first error says only that; the next says what it was waiting for.
      const messages = (last?.errors ?? []).map((error) => error.message)
      const error = messages.length > 0 ? messages.join('\n\n') : 'No error message'
      const page = await pageAtFailure(last)
      // With DEBUG=pw:browser, the browser's own output lands in the test's stderr.
      const crashes = crashLinesOf((last?.stderr ?? []).map((entry) => entry.text ?? '').join(''))
      failures.push({
        title: `[${test.projectName}] ${[...titles, spec.title].join(' › ')}`,
        file: spec.file,
        line: spec.line,
        message: [
          firstLines(plain(error), MAX_ERROR_LINES),
          ...(crashes.length > 0
            ? ['', 'Browser output:', firstLines(crashes.join('\n'), MAX_CRASH_LINES)]
            : []),
          ...(page ? ['', 'The page then:', page] : []),
        ].join('\n'),
      })
    }
  }
  for (const child of suite.suites ?? []) {
    // File suites are named after the file, which the annotation already shows.
    await collect(
      child,
      child.file && child.title === child.file ? titles : [...titles, child.title],
    )
  }
}
for (const suite of report.suites ?? []) await collect(suite, [])

console.log(`${failures.length} failed end-to-end test(s)`)
for (const failure of failures.slice(0, MAX_ANNOTATIONS)) {
  const where = `file=web/e2e/${escapeProperty(failure.file)},line=${failure.line}`
  console.log(
    `::error ${where},title=${escapeProperty(failure.title)}::${escapeData(failure.message)}`,
  )
}
for (const failure of failures.slice(MAX_ANNOTATIONS)) console.log(`Also failed: ${failure.title}`)

if (browserLogPath) {
  let log = ''
  try {
    log = await readFile(browserLogPath, 'utf8')
  } catch {
    // No browser output was kept.
  }
  const crashLines = crashLinesOf(log)
  if (crashLines.length > 0) {
    console.log(
      `::error title=Browser output about crashes (${crashLines.length} lines)::${escapeData(
        firstLines(crashLines.join('\n'), MAX_CRASH_LINES),
      )}`,
    )
  }
}
