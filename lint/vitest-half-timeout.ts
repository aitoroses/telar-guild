import type { Reporter, TestCase } from "vitest/node";

export const overHalfTimeout = (input: {
  readonly duration: number;
  readonly timeout: number;
}): boolean => input.timeout > 0 && input.duration > input.timeout / 2;

export class HalfTimeoutReporter implements Reporter {
  private slow: string[] = [];

  onTestRunStart(): void {
    this.slow = [];
  }

  onTestCaseResult(testCase: TestCase): void {
    const duration = testCase.diagnostic()?.duration;
    const timeout = testCase.options.timeout;
    if (
      testCase.result().state === "passed" &&
      duration !== undefined &&
      timeout !== undefined &&
      overHalfTimeout({ duration, timeout })
    ) {
      this.slow.push(
        `${testCase.module.moduleId} > ${testCase.fullName}: ${duration.toFixed(0)} ms is more than half its ${timeout} ms timeout`,
      );
    }
  }

  onTestRunEnd(): void {
    if (this.slow.length === 0) return;
    for (const line of this.slow) process.stderr.write(`${line}\n`);
    process.stderr.write(
      "Shorten the test or split it at its checkpoints; never raise its timeout.\n" +
        `FAIL ${this.slow.length} passing test(s) took more than half their timeout\n`,
    );
    process.exitCode = 1;
  }
}
