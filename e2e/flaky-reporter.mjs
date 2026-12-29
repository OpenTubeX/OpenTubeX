import { writeFileSync } from 'node:fs'
import { relative } from 'node:path'

/** Annotates a failed live attempt during which YouTube blocked this machine's IP address. */
export const YOUTUBE_REFUSED = 'youtube-refused'

/** @param {import('@playwright/test/reporter').TestCase} test */
function failedOnlyWhileRefused(test) {
  return test.results
    .filter(result => result.status !== 'passed' && result.status !== 'skipped')
    .every(result => result.annotations.some(({ type }) => type === YOUTUBE_REFUSED))
}

/**
 * Lists tests that failed and then passed on retry. CI sets E2E_FLAKY_REPORT
 * to collect them for the flaky-test issue and annotates each one. Leaves out
 * network tests that fell back to recordings because YouTube refused the
 * runner, which says nothing about the test.
 */
export default class FlakyReporter {
  onBegin(config, suite) {
    this.suite = suite
  }

  onEnd() {
    const output = process.env.E2E_FLAKY_REPORT
    if (!output) return
    const retried = this.suite.allTests().filter(test => test.outcome() === 'flaky')
    const refused = retried.filter(failedOnlyWhileRefused)
    if (refused.length > 0 && process.env.GITHUB_ACTIONS) {
      console.log(`::notice title=YouTube refused this runner::${refused.length} network tests fell back to recorded responses`)
    }
    const flaky = retried.filter(test => !refused.includes(test)).map(test => ({
      project: test.parent.project().name,
      // titlePath: root, project, file, then describe blocks and the title.
      title: test.titlePath().slice(3).join(' › '),
      // CI runs from the repository root, which annotations resolve against.
      file: relative(process.cwd(), test.location.file),
      line: test.location.line
    }))
    if (flaky.length === 0) return
    writeFileSync(output, JSON.stringify(flaky))
    if (process.env.GITHUB_ACTIONS) {
      for (const { project, title, file, line } of flaky) {
        console.log(`::warning file=${file},line=${line},title=Flaky test::[${project}] ${title} passed only on retry`)
      }
    }
  }

  printsToStdio() {
    return false
  }
}
