import * as Result from "effect/Result";
import { describe, expect, it } from "vitest";
import { admitGuildConfig, testConfigInput } from "../../config/index.ts";
import { guildInstallation } from "../index.ts";

// Proof for guild outcome 8 (c-000296), written from its doneWhen before any build: an account
// carries an optional cacheTtlMs, admitted as a positive integer and projected into the rules the
// bb runner reads.

const HOUR = 3_600_000;

describe("guild outcome 8 proof: AccountConfig.cacheTtlMs", () => {
  it("admits an account cacheTtlMs, projects it into rules.accounts, and refuses 0 or a fraction", () => {
    const base = testConfigInput();
    const [primary, ...rest] = base.accounts;
    if (primary === undefined) throw new Error("fixture has an account");
    const withTtl = (cacheTtlMs: number) => ({
      ...base,
      accounts: [{ ...primary, cacheTtlMs }, ...rest],
    });

    const admitted = admitGuildConfig(withTtl(HOUR));
    expect(Result.isSuccess(admitted)).toBe(true);
    if (Result.isFailure(admitted)) return;
    const accounts = guildInstallation(admitted.success).rules?.["accounts"];
    expect(accounts).toMatchObject([{ id: primary.id, cacheTtlMs: HOUR }, {}]);
    const second: unknown = Array.isArray(accounts) ? accounts[1] : undefined;
    expect(typeof second === "object" && second !== null && "cacheTtlMs" in second).toBe(false);

    expect(Result.isFailure(admitGuildConfig(withTtl(0)))).toBe(true);
    expect(Result.isFailure(admitGuildConfig(withTtl(1.5)))).toBe(true);
  });
});
