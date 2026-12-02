// Turns the JSON report of an end-to-end run into GitHub annotations: one per
// failed test, with its last attempt's error. Annotations can be read without
// signing in to GitHub, and GitHub keeps only the first ten of each step, so
// the reporter's own (one per attempt) can hide later failures.
//
//   node e2e/report-failures.mjs test-results/e2e-results.json

import { readFile } from 'node:fs/promises'

const MAX_ANNOTATIONS = 10
const MAX_LINES = 30

const report = JSON.parse(await readFile(process.argv[2], 'utf8'))

/** Colour codes from the terminal reporter make the text unreadable on GitHub. */
const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '')
const escapeData = (text) => text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A')
const escapeProperty = (text) => escapeData(text).replace(/:/g, '%3A').replace(/,/g, '%2C')

const failures = []
function collect(suite, titles) {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      if (test.status !== 'unexpected') continue
      const last = test.results?.at(-1)
      // A timeout's first error says only that; the next says what it was waiting for.
      const messages = (last?.errors ?? []).map((error) => error.message)
      const message = messages.length > 0 ? messages.join('\n\n') : 'No error message'
      failures.push({
        title: `[${test.projectName}] ${[...titles, spec.title].join(' › ')}`,
        file: spec.file,
        line: spec.line,
        message: plain(message).split('\n').slice(0, MAX_LINES).join('\n'),
      })
    }
  }
  for (const child of suite.suites ?? []) {
    // File suites are named after the file, which the annotation already shows.
    collect(child, child.file && child.title === child.file ? titles : [...titles, child.title])
  }
}
for (const suite of report.suites ?? []) collect(suite, [])

console.log(`${failures.length} failed end-to-end test(s)`)
for (const failure of failures.slice(0, MAX_ANNOTATIONS)) {
  const where = `file=web/e2e/${escapeProperty(failure.file)},line=${failure.line}`
  console.log(
    `::error ${where},title=${escapeProperty(failure.title)}::${escapeData(failure.message)}`,
  )
}
for (const failure of failures.slice(MAX_ANNOTATIONS)) console.log(`Also failed: ${failure.title}`)
