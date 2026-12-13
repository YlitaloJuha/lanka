// Prints one compact line per finished test for scripts/e2e.ts: "@@ <passed> <failed> <skipped>", and the title of a failure.

import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter';

export default class ShardReporter implements Reporter {
  passed = 0;
  failed = 0;
  skipped = 0;
  onTestEnd(test: TestCase, result: TestResult) {
    if (result.status === 'skipped') this.skipped++;
    else if (result.status === test.expectedStatus) this.passed++;
    else {
      this.failed++;
      console.log(`!! ${test.titlePath().slice(2).join(' > ')}`);
    }
    console.log(`@@ ${this.passed} ${this.failed} ${this.skipped}`);
  }
  printsToStdio() {
    return true;
  }
}
