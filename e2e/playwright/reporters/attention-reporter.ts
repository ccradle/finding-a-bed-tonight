import { appendFileSync } from 'node:fs';
import { basename } from 'node:path';
import type { FullConfig, Reporter, Suite, TestCase } from '@playwright/test/reporter';

/**
 * CI only. A run stays green when a test passes on a retry or skips itself, so nobody looks. This names those
 * tests in the log, as warnings on the run, and in the run's summary. It never fails the run.
 */

/** Tests that are not meant to run in CI. Any other skip is reported. */
const NOT_FOR_CI = [
  /^(visual-main|chat-visual)\.spec/, // pictures rendered on Windows (#308)
  /^(audience-pages-a11y|contact-info-static|reentry-story-a11y|feedback-link-discipline)\.spec/, // pages in the website repository
  /^platform-training-walkthrough\.spec/, // run by hand
];

export default class AttentionReporter implements Reporter {
  private suite?: Suite;

  onBegin(_config: FullConfig, suite: Suite) { this.suite = suite; }

  onEnd() {
    const tests = this.suite?.allTests() ?? [];
    const file = (t: TestCase) => basename(t.location.file);
    const name = (t: TestCase) => `${file(t)}:${t.location.line} ${t.title}`;
    const retried = tests.filter((t) => t.outcome() === 'flaky');
    const skipped = tests.filter((t) => t.outcome() === 'skipped' && !NOT_FOR_CI.some((r) => r.test(file(t))));
    const why = (t: TestCase) => {
      const text = t.results[0]?.error?.message ?? t.results.at(-1)?.annotations?.find((a) => a.type === 'skip')?.description ?? 'no reason given';
      return text.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].slice(0, 200);
    };
    const summary: string[] = [];
    for (const [title, list] of [['Passed only on a retry', retried], ['Skipped itself', skipped]] as const) {
      if (list.length === 0) continue;
      summary.push(`### ${title}: ${list.length}`, '');
      for (const t of list) {
        const line = `${name(t)}: ${why(t)}`;
        console.log(`::warning title=${title}::${line.replace(/%/g, '%25')}`);
        summary.push(`- ${line.replace(/</g, '&lt;')}`);
      }
      summary.push('');
    }
    console.log(`Needs a look: ${retried.length} passed only on a retry, ${skipped.length} skipped themselves.`);
    if (summary.length && process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
  }
}
