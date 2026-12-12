import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TelarSpecV1 } from "telar/spec";
import { describe, expect, it } from "vitest";
import { checkGates, type GateBaseline, type GateBaselineEntry } from "../lint/check-gates.ts";
import { testConfig } from "../modules/config/index.ts";
import {
  PROMOTED_GUILD_CHECKS,
  guildInstallation,
  type GatePromotion,
} from "../modules/protocols/index.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

const isRec = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["checks"]);

const isGateBaseline = (value: unknown): value is GateBaseline =>
  isRec(value) && Array.isArray(value["stdGating"]) && isRec(value["gates"]);

function cloneSpec(spec: TelarSpecV1): TelarSpecV1 {
  const copy: unknown = JSON.parse(JSON.stringify(spec));
  if (!isSpec(copy)) throw new Error("expected compiled TelarSpecV1");
  return copy;
}

function compiledPair(): readonly TelarSpecV1[] {
  return [guildInstallation(testConfig()), guildInstallation(testConfig({ federation: true }))];
}

function readCommittedBaseline(): GateBaseline {
  const raw: unknown = JSON.parse(
    fs.readFileSync(path.join(ROOT, "lint/gate-baseline.json"), "utf8"),
  );
  if (!isGateBaseline(raw)) throw new Error("invalid gate baseline json");
  return raw;
}

function sortedGates(
  gates: Readonly<Record<string, GateBaselineEntry>>,
): Record<string, GateBaselineEntry> {
  const out: Record<string, GateBaselineEntry> = {};
  for (const key of Object.keys(gates).toSorted()) {
    const entry = gates[key];
    if (entry !== undefined) out[key] = entry;
  }
  return out;
}

function addCheckToSpecs(
  specs: readonly TelarSpecV1[],
  id: string,
  advisory: boolean,
): readonly TelarSpecV1[] {
  return specs.map((spec) => {
    const copy = cloneSpec(spec);
    (copy.checks as Record<string, unknown>)[id] = advisory
      ? { input: "repo-head-check", advisory: true }
      : { input: "repo-head-check" };
    return copy;
  });
}

function withTempDir(prefix: string, run: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(tmpdir(), prefix));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function withTempGitRepo(run: (dir: string, git: (args: readonly string[]) => void) => void): void {
  withTempDir("guild-gates-check-", (dir) => {
    const git = (args: readonly string[]): void => {
      execFileSync("git", [...args], { cwd: dir, stdio: "pipe" });
    };
    git(["init", "-q"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    run(dir, git);
  });
}

const VALID_EVIDENCE = [
  { kind: "case", id: "c-000042", title: "Real passing case on beta" },
] as const;

describe("lint/check-gates", () => {
  it("passes on the committed baseline, protocol files, and current compiled specs", () => {
    expect(checkGates({ rootDir: ROOT, base: "" })).toEqual([]);
  });

  it("refuses raw telar/spec check() and namespace imports across statement boundaries", () => {
    withTempDir("guild-gates-imports-", (dir) => {
      fs.writeFileSync(
        path.join(dir, "checks.ts"),
        'import { check } from "telar/spec";\nexport const ok = check;\n',
      );
      fs.writeFileSync(
        path.join(dir, "allowed.ts"),
        [
          'import { check } from "./other.ts";',
          'import { checkFailed, type Check, type check as CheckFn } from "telar/spec";',
          'import type * as SpecTypes from "telar/spec";',
          "export type C = Check;",
          "export type F = CheckFn;",
          "export type S = SpecTypes.TelarSpecV1;",
          "export const f = [check, checkFailed];",
        ].join("\n"),
      );
      expect(checkGates({ rootDir: ROOT, protocolsLibDir: dir, base: "" })).toEqual([]);

      const assertRefused = (fileName: string, content: string): void => {
        const abs = path.join(dir, fileName);
        fs.writeFileSync(abs, content);
        const findings = checkGates({ rootDir: ROOT, protocolsLibDir: dir, base: "" });
        fs.rmSync(abs);
        expect(
          findings.some((f) => f.message.includes(fileName)),
          fileName,
        ).toBe(true);
      };

      assertRefused(
        "raw-named.ts",
        'import { check, contract, t } from "telar/spec";\nexport const bad = check;\n',
      );
      assertRefused(
        "raw-quoted.ts",
        'import { "check" as rawCheck } from "telar/spec";\nexport { rawCheck };\n',
      );
      assertRefused(
        "after-node-import.ts",
        'import { createHash } from "node:crypto";\nimport { check, contract, t } from "telar/spec";\nexport const bad = [createHash, check];\n',
      );
      assertRefused(
        "after-line-comment.ts",
        'const x = 1// comment\nimport { check } from "telar/spec";\nexport const bad = [x, check];\n',
      );
      assertRefused(
        "raw-ns-destructure.ts",
        'import * as spec from "telar/spec";\nconst { check } = spec;\nexport const bad = check;\n',
      );
      assertRefused(
        "raw-ns-dot.ts",
        'import * as spec from "telar/spec";\nexport const bad = spec.check;\n',
      );
      assertRefused("raw-export-star.ts", 'export * from "telar/spec";\n');
    });
  });

  it("accepts a newly added advisory check and refuses it when compiled gating", () => {
    const base = readCommittedBaseline();
    const baseline: GateBaseline = {
      stdGating: base.stdGating,
      gates: sortedGates({ ...base.gates, "guild.new-probe": { status: "advisory" } }),
    };
    expect(
      checkGates({
        rootDir: ROOT,
        specs: addCheckToSpecs(compiledPair(), "guild.new-probe", true),
        baseline,
        base: "",
      }),
    ).toEqual([]);

    const gatingFindings = checkGates({
      rootDir: ROOT,
      specs: addCheckToSpecs(compiledPair(), "guild.new-probe", false),
      baseline,
      base: "",
    });
    expect(
      gatingFindings.some(
        (f) => f.check === "guild.new-probe" && /compiled as gating/i.test(f.message),
      ),
    ).toBe(true);
  });

  it("refuses promoting without canonical gate-promotion case, decision, and case-kind evidence refs", () => {
    const base = readCommittedBaseline();
    const specs = addCheckToSpecs(compiledPair(), "guild.new-probe", false);
    const checkBadPromoted = (entry: Record<string, unknown>, label: string): void => {
      const badGates: Record<string, unknown> = { ...base.gates, "guild.new-probe": entry };
      const badBaseline = {
        stdGating: base.stdGating,
        gates: Object.fromEntries(
          Object.keys(badGates)
            .toSorted()
            .map((k) => [k, badGates[k]]),
        ),
      };
      const findings = checkGates({ rootDir: ROOT, specs, baseline: badBaseline, base: "" });
      expect(
        findings.some(
          (f) => f.check === "guild.new-probe" && /case-kind evidence/i.test(f.message),
        ),
        label,
      ).toBe(true);
    };

    checkBadPromoted(
      { status: "promoted", case: "c-000099", decision: "f-000100#0", evidence: [] },
      "empty evidence",
    );
    checkBadPromoted(
      {
        status: "promoted",
        case: "c-000099",
        decision: "f-000100#0",
        evidence: [{ kind: "pr", id: "220", title: "Non-case ref" }],
      },
      "non-case evidence kind",
    );
    checkBadPromoted(
      {
        status: "promoted",
        case: "not-a-case",
        decision: "f-000100#0",
        evidence: VALID_EVIDENCE,
      },
      "malformed gate-promotion case id",
    );
    checkBadPromoted(
      {
        status: "promoted",
        case: "c-000099",
        decision: "not-a-decision",
        evidence: VALID_EVIDENCE,
      },
      "malformed decision id",
    );
    checkBadPromoted(
      {
        status: "promoted",
        case: "c-000099",
        decision: "f-000100#0",
        evidence: [{ kind: "case", id: "arbitrary-id", title: "Bad case id" }],
      },
      "malformed evidence case id",
    );

    const mismatchedRegistry: Readonly<Record<string, GatePromotion>> = {
      ...PROMOTED_GUILD_CHECKS,
      "guild.new-probe": {
        kind: "promoted",
        case: "c-000099",
        decision: "f-000101#0",
        evidence: VALID_EVIDENCE,
      },
    };
    const validBaseline: GateBaseline = {
      stdGating: base.stdGating,
      gates: sortedGates({
        ...base.gates,
        "guild.new-probe": {
          status: "promoted",
          case: "c-000099",
          decision: "f-000100#0",
          evidence: VALID_EVIDENCE,
        },
      }),
    };
    const mismatchFindings = checkGates({
      rootDir: ROOT,
      specs,
      baseline: validBaseline,
      promotedChecks: mismatchedRegistry,
      base: "",
    });
    expect(
      mismatchFindings.some(
        (f) =>
          f.check === "guild.new-probe" && /does not match PROMOTED_GUILD_CHECKS/i.test(f.message),
      ),
    ).toBe(true);
  });

  it("refuses stale entries in baseline and PROMOTED_GUILD_CHECKS", () => {
    const base = readCommittedBaseline();
    const staleBaseline: GateBaseline = {
      stdGating: base.stdGating,
      gates: sortedGates({ ...base.gates, "guild.retired": { status: "advisory" } }),
    };
    const findings = checkGates({ rootDir: ROOT, baseline: staleBaseline, base: "" });
    expect(findings.some((f) => f.check === "guild.retired" && /stale/i.test(f.message))).toBe(
      true,
    );

    const staleRegistry: Readonly<Record<string, GatePromotion>> = {
      ...PROMOTED_GUILD_CHECKS,
      "guild.retired-promo": { kind: "grandfathered" },
    };
    const regFindings = checkGates({
      rootDir: ROOT,
      promotedChecks: staleRegistry,
      base: "",
    });
    expect(
      regFindings.some((f) => f.check === "guild.retired-promo" && /stale/i.test(f.message)),
    ).toBe(true);
  });

  it("enforces advisory-first and non-growing grandfathered/stdGating against GATE_BASE", () => {
    const committed = readCommittedBaseline();
    withTempGitRepo((dir, git) => {
      const baselineDir = path.join(dir, "lint");
      const protocolsLibDir = path.join(dir, "modules/protocols/lib");
      fs.mkdirSync(baselineDir, { recursive: true });
      fs.mkdirSync(protocolsLibDir, { recursive: true });

      const baseBaseline: GateBaseline = {
        stdGating: committed.stdGating,
        gates: sortedGates({ ...committed.gates, "guild.alpha": { status: "advisory" } }),
      };
      fs.writeFileSync(path.join(baselineDir, "gate-baseline.json"), JSON.stringify(baseBaseline));
      git(["add", "lint/gate-baseline.json"]);
      git(["commit", "-q", "-m", "base"]);

      // 1. Promoting an existing advisory check with valid evidence passes against GATE_BASE.
      const promotedAlpha: GatePromotion = {
        kind: "promoted",
        case: "c-000099",
        decision: "f-000100#0",
        evidence: VALID_EVIDENCE,
      };
      const nextPromoted: GateBaseline = {
        stdGating: committed.stdGating,
        gates: sortedGates({
          ...committed.gates,
          "guild.alpha": {
            status: "promoted",
            case: "c-000099",
            decision: "f-000100#0",
            evidence: VALID_EVIDENCE,
          },
        }),
      };
      expect(
        checkGates({
          rootDir: dir,
          protocolsLibDir,
          specs: addCheckToSpecs(compiledPair(), "guild.alpha", false),
          baseline: nextPromoted,
          promotedChecks: { ...PROMOTED_GUILD_CHECKS, "guild.alpha": promotedAlpha },
          base: "HEAD",
        }),
      ).toEqual([]);

      // 2. Adding a brand-new check directly as promoted is refused against GATE_BASE.
      const newAsPromoted: GateBaseline = {
        stdGating: committed.stdGating,
        gates: sortedGates({
          ...committed.gates,
          "guild.alpha": { status: "advisory" },
          "guild.beta": {
            status: "promoted",
            case: "c-000101",
            decision: "f-000102#0",
            evidence: VALID_EVIDENCE,
          },
        }),
      };
      const specsWithBeta = addCheckToSpecs(
        addCheckToSpecs(compiledPair(), "guild.alpha", true),
        "guild.beta",
        false,
      );
      const newPromotedFindings = checkGates({
        rootDir: dir,
        protocolsLibDir,
        specs: specsWithBeta,
        baseline: newAsPromoted,
        promotedChecks: {
          ...PROMOTED_GUILD_CHECKS,
          "guild.beta": {
            kind: "promoted",
            case: "c-000101",
            decision: "f-000102#0",
            evidence: VALID_EVIDENCE,
          },
        },
        base: "HEAD",
      });
      expect(
        newPromotedFindings.some(
          (f) => f.check === "guild.beta" && /cannot start gating/i.test(f.message),
        ),
      ).toBe(true);

      // 3. Growing grandfathered entries is refused against GATE_BASE.
      const growGrandfathered: GateBaseline = {
        stdGating: committed.stdGating,
        gates: sortedGates({
          ...committed.gates,
          "guild.alpha": { status: "grandfathered" },
        }),
      };
      const gfFindings = checkGates({
        rootDir: dir,
        protocolsLibDir,
        specs: addCheckToSpecs(compiledPair(), "guild.alpha", false),
        baseline: growGrandfathered,
        promotedChecks: { ...PROMOTED_GUILD_CHECKS, "guild.alpha": { kind: "grandfathered" } },
        base: "HEAD",
      });
      expect(
        gfFindings.some((f) => f.check === "guild.alpha" && /grandfathered/i.test(f.message)),
      ).toBe(true);

      // 4. Growing stdGating is refused against GATE_BASE.
      const growStd: GateBaseline = {
        stdGating: [...committed.stdGating, "guild.sneaky"].toSorted(),
        gates: sortedGates({ ...committed.gates, "guild.alpha": { status: "advisory" } }),
      };
      const stdFindings = checkGates({
        rootDir: dir,
        protocolsLibDir,
        specs: addCheckToSpecs(
          addCheckToSpecs(compiledPair(), "guild.alpha", true),
          "guild.sneaky",
          false,
        ),
        baseline: growStd,
        base: "HEAD",
      });
      expect(
        stdFindings.some((f) => f.check === "guild.sneaky" && /stdGating/i.test(f.message)),
      ).toBe(true);
    });
  });
});
