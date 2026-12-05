import { describe, expect, it } from "vitest";
import { overHalfTimeout } from "../lint/vitest-half-timeout.ts";

describe("overHalfTimeout", () => {
  it("is false at exactly half the timeout", () => {
    expect(overHalfTimeout({ duration: 6000, timeout: 12_000 })).toBe(false);
  });
  it("is true one millisecond past half the timeout", () => {
    expect(overHalfTimeout({ duration: 6001, timeout: 12_000 })).toBe(true);
  });
  it("is false when the test has no timeout", () => {
    expect(overHalfTimeout({ duration: 60_000, timeout: 0 })).toBe(false);
  });
});
