import { afterEach, describe, expect, it } from "vitest";
import { fakeFiles, fakeRead, type RunnerSeatRef, type WorldPowers } from "telar/spec";
import {
  CACHEDIR_TAG_SIGNATURE,
  GUILD_ACP_RUNTIME_ID,
  cargoAllocationReceipt,
  cargoCacheDirTag,
  deriveCargoProofCachePlan,
  guildAcpRuntime,
  parseCanonicalSeatId,
  provisionCargoProofCache,
} from "../index.ts";
import { createWorld, removeWorlds } from "./seat-world.ts";

afterEach(removeWorlds);

const OPTED_IN_RULES = {
  projects: {
    telar: {
      cargoProofCache: true,
      repos: [
        { id: "telar", remote: "https://example.com/telar.git", defaultBranch: "main" },
        { id: "telar-guild", remote: "https://example.com/telar-guild.git", defaultBranch: "main" },
      ],
    },
    disabled: {
      cargoProofCache: false,
      repos: [
        { id: "disabled", remote: "https://example.com/disabled.git", defaultBranch: "main" },
      ],
    },
    legacy: {
      repos: [{ id: "legacy", remote: "https://example.com/legacy.git", defaultBranch: "main" }],
    },
  },
};

function seatRef(overrides: Partial<RunnerSeatRef> = {}): RunnerSeatRef {
  return {
    installation: "telar",
    seat: "s-000804",
    role: "builder",
    binding: { kind: "field", field: "project", value: "telar" },
    ...overrides,
  };
}

function readOnlyPowers(
  cacheRoot: string | null = "/state/telar/roots/cache",
  cases: readonly { readonly id: string; readonly project: string }[] = [],
): Pick<WorldPowers, "read" | "roots"> {
  return {
    roots: {
      config: "/state/telar/config",
      home: "/state/telar/roots/home",
      repos: "/state/telar/roots/repos",
      workspaces: "/state/telar/roots/workspaces",
      ...(cacheRoot !== null ? { cache: cacheRoot } : {}),
    },
    read: fakeRead({
      rules: OPTED_IN_RULES,
      cases: cases.map(({ id, project }) => ({
        id,
        protocol: "outcome",
        parent: null,
        scope: project,
        state: "building",
        phase: "open",
        data: { project, title: "Test outcome" },
      })),
    }),
  };
}

describe("cargo proof cache derivation and runtime wiring", () => {
  it("derives exact paths for six- and seven-digit canonical seat ids with no installation, case, role, or session", () => {
    const cacheRoot = "/var/lib/telar/roots/cache";
    const sixDigit = deriveCargoProofCachePlan(
      seatRef({
        installation: "prod-alpha",
        seat: "s-000804",
        role: "verifier",
        binding: { kind: "case", case_id: "c-000901" },
      }),
      undefined,
      readOnlyPowers(cacheRoot, [{ id: "c-000901", project: "telar" }]),
    );
    expect(sixDigit).toBeDefined();
    expect(sixDigit?.relativeRoot).toBe("telar/cargo-target-s-000804");
    expect(sixDigit?.targetDir).toBe(`${cacheRoot}/telar/cargo-target-s-000804`);
    expect(sixDigit?.buildDir).toBe(`${cacheRoot}/telar/cargo-target-s-000804/intermediates`);
    expect(sixDigit?.darwinCheckDir).toBe(`${cacheRoot}/telar/cargo-target-s-000804/darwin-check`);
    expect(sixDigit?.isolatedDir).toBe(`${cacheRoot}/telar/cargo-target-s-000804/isolated`);
    expect(sixDigit?.isolatedBuildDir).toBe(
      `${cacheRoot}/telar/cargo-target-s-000804/isolated/intermediates`,
    );
    expect(sixDigit?.isolatedDarwinCheckDir).toBe(
      `${cacheRoot}/telar/cargo-target-s-000804/isolated/darwin-check`,
    );
    for (const dir of sixDigit?.reservedDirs ?? []) {
      expect(dir.absolutePath).not.toContain("prod-alpha");
      expect(dir.absolutePath).not.toContain("c-000901");
      expect(dir.absolutePath).not.toContain("verifier");
    }

    const sevenDigit = deriveCargoProofCachePlan(
      seatRef({ seat: "s-1000000" }),
      undefined,
      readOnlyPowers(cacheRoot),
    );
    expect(sevenDigit?.relativeRoot).toBe("telar/cargo-target-s-1000000");
    expect(sevenDigit?.targetDir).toBe(`${cacheRoot}/telar/cargo-target-s-1000000`);
    expect(parseCanonicalSeatId("s-000000")).toBe("s-000000");
    expect(parseCanonicalSeatId("s-000804")).toBe("s-000804");
    expect(parseCanonicalSeatId("s-1000000")).toBe("s-1000000");
    expect(parseCanonicalSeatId("s-18446744073709551615")).toBe("s-18446744073709551615");
  });

  it("refuses aliases, extra padding, uppercase, prefixes, traversal, and u64 overflow", () => {
    const invalidSeatIds = [
      "s-804",
      "s-0000804",
      "s-0000000",
      "S-000804",
      "telar/s-000804",
      "../s-000804",
      "s-000804/sub",
      "s-18446744073709551616",
      "s--000804",
      "s-000804 ",
      "",
    ];
    for (const bad of invalidSeatIds) {
      expect(parseCanonicalSeatId(bad), bad).toBeUndefined();
      expect(() =>
        deriveCargoProofCachePlan(seatRef({ seat: bad }), undefined, readOnlyPowers()),
      ).toThrow(/role=builder.*Fix:/);
    }
  });

  it("returns no plan without touching cache for non-proof roles, disabled projects, old rules, and home seats", () => {
    const missingCachePowers = readOnlyPowers(null);
    for (const role of ["lead", "chief-of-staff", "area", "area-architect", "topic", "user"]) {
      expect(
        deriveCargoProofCachePlan(
          seatRef({ role }),
          { CARGO_TARGET_DIR: "/x" },
          missingCachePowers,
        ),
      ).toBeUndefined();
    }
    expect(
      deriveCargoProofCachePlan(
        seatRef({ binding: { kind: "field", field: "project", value: "disabled" } }),
        { CARGO_TARGET_DIR: "/x" },
        missingCachePowers,
      ),
    ).toBeUndefined();
    expect(
      deriveCargoProofCachePlan(
        seatRef({ binding: { kind: "field", field: "project", value: "legacy" } }),
        { CARGO_TARGET_DIR: "/x" },
        missingCachePowers,
      ),
    ).toBeUndefined();
    expect(
      deriveCargoProofCachePlan(
        seatRef({ binding: { kind: "all" } }),
        { CARGO_TARGET_DIR: "/x" },
        missingCachePowers,
      ),
    ).toBeUndefined();
  });

  it("rejects conflicting profile env keys and missing or unsafe cache root before spawn", () => {
    for (const key of ["CARGO_TARGET_DIR", "CARGO_BUILD_BUILD_DIR", "CARGO_BUILD_TARGET_DIR"]) {
      expect(() =>
        deriveCargoProofCachePlan(
          seatRef({ role: "reviewer", seat: "s-000804" }),
          { [key]: "/state/telar/roots/cache/other" },
          readOnlyPowers(),
        ),
      ).toThrow(new RegExp(`role=reviewer seat=s-000804.*key=${key}.*Fix:`));
    }
    expect(() => deriveCargoProofCachePlan(seatRef(), undefined, readOnlyPowers(null))).toThrow(
      /role=builder seat=s-000804.*roots\/cache.*Fix:/,
    );
    expect(() =>
      deriveCargoProofCachePlan(seatRef(), undefined, readOnlyPowers("relative/cache")),
    ).toThrow(/role=builder seat=s-000804.*Fix:/);
  });

  it("writes standard CACHEDIR.TAG files on eligible start and preserves resumeCmd using read and roots only", () => {
    const world = createWorld();
    const files = fakeFiles({ roots: { workspaces: {}, cache: {} } });
    const cacheRoot = `${world.roots.home}/../cache`;
    const cleanCacheRoot = `${world.roots.home}-cache`;
    const powers: WorldPowers = {
      ...world.powers({
        rules: {
          projects: {
            telar: {
              cargoProofCache: true,
              repos: [{ id: "app", remote: world.remote, defaultBranch: "main" }],
            },
          },
        },
      }),
      roots: { ...world.roots, cache: cleanCacheRoot },
      files,
    };
    const seat = seatRef({ seat: "s-000804", role: "architect" });
    const profileEnv = { CUSTOM_FLAG: "keep-me" } as const;
    const spec = guildAcpRuntime.start(
      {
        seat,
        profile: {
          runtime: GUILD_ACP_RUNTIME_ID,
          account: "acct-a",
          cfg: {
            executable: "demo",
            env: profileEnv,
            resumeCmd: ["demo", "--resume", "{session}"],
          },
        },
        workspace: "",
        prompt: "design",
        session: "new",
        debts: [],
      },
      powers,
    );

    const expectedR = `${cleanCacheRoot}/telar/cargo-target-s-000804`;
    expect(spec.env).toEqual({
      CUSTOM_FLAG: "keep-me",
      CARGO_TARGET_DIR: expectedR,
      CARGO_BUILD_BUILD_DIR: `${expectedR}/intermediates`,
    });
    expect(profileEnv).toEqual({ CUSTOM_FLAG: "keep-me" });
    const expectedPlan = deriveCargoProofCachePlan(seat, undefined, powers);
    expect(expectedPlan).toBeDefined();
    if (expectedPlan === undefined) return;
    expect(spec.promptPrefix).toContain(cargoAllocationReceipt(expectedPlan));
    const rootTag = files.read("cache", "telar/cargo-target-s-000804/CACHEDIR.TAG");
    expect(rootTag).toBe(cargoCacheDirTag("telar", "s-000804", "root"));
    expect(rootTag?.startsWith(CACHEDIR_TAG_SIGNATURE)).toBe(true);
    for (const child of [
      "intermediates",
      "darwin-check",
      "isolated",
      "isolated/intermediates",
      "isolated/darwin-check",
    ]) {
      expect(files.read("cache", `telar/cargo-target-s-000804/${child}/CACHEDIR.TAG`)).toBe(
        cargoCacheDirTag("telar", "s-000804", child),
      );
    }

    // resumeCmd uses read and roots only (no files power)
    const resumed = guildAcpRuntime.resumeCmd?.(
      {
        runtime: GUILD_ACP_RUNTIME_ID,
        account: "acct-a",
        cfg: {
          executable: "demo",
          env: { CUSTOM_FLAG: "keep-me" },
          resumeCmd: ["demo", "{session}"],
        },
      },
      "sess-1",
      "",
      { seat, powers: { read: powers.read, roots: powers.roots } },
    );
    expect(resumed?.env).toEqual({
      CUSTOM_FLAG: "keep-me",
      CARGO_TARGET_DIR: expectedR,
      CARGO_BUILD_BUILD_DIR: `${expectedR}/intermediates`,
    });

    // Rejects mismatched tag without retagging
    const foreignFiles = fakeFiles({
      roots: {
        cache: {
          "telar/cargo-target-s-000804/CACHEDIR.TAG": `${CACHEDIR_TAG_SIGNATURE}\n# other-owner\n`,
        },
      },
    });
    const plan = deriveCargoProofCachePlan(seat, undefined, powers);
    expect(plan).toBeDefined();
    if (plan === undefined) return;
    expect(() =>
      provisionCargoProofCache(plan, seat, { files: foreignFiles, roots: powers.roots }),
    ).toThrow(/role=architect seat=s-000804.*Fix:/);
    expect(foreignFiles.read("cache", "telar/cargo-target-s-000804/CACHEDIR.TAG")).toBe(
      `${CACHEDIR_TAG_SIGNATURE}\n# other-owner\n`,
    );

    // Late child conflict (root valid, intermediates absent, darwin-check foreign) writes zero files
    const validRootTag = cargoCacheDirTag("telar", "s-000804", "root");
    const foreignDarwinTag = `${CACHEDIR_TAG_SIGNATURE}\n# project: other\n# seat: s-999999\n`;
    const lateConflictFiles = fakeFiles({
      roots: {
        cache: {
          "telar/cargo-target-s-000804/CACHEDIR.TAG": validRootTag,
          "telar/cargo-target-s-000804/darwin-check/CACHEDIR.TAG": foreignDarwinTag,
        },
      },
    });
    expect(() =>
      provisionCargoProofCache(plan, seat, { files: lateConflictFiles, roots: powers.roots }),
    ).toThrow(/role=architect seat=s-000804.*darwin-check.*Fix:/);
    expect(lateConflictFiles.read("cache", "telar/cargo-target-s-000804/CACHEDIR.TAG")).toBe(
      validRootTag,
    );
    expect(
      lateConflictFiles.read("cache", "telar/cargo-target-s-000804/darwin-check/CACHEDIR.TAG"),
    ).toBe(foreignDarwinTag);
    for (const untouched of [
      "intermediates",
      "isolated",
      "isolated/intermediates",
      "isolated/darwin-check",
    ]) {
      expect(
        lateConflictFiles.read("cache", `telar/cargo-target-s-000804/${untouched}/CACHEDIR.TAG`),
      ).toBeUndefined();
    }

    // Resuming an interrupted setup (valid root tag + missing children) completes cleanly
    const partialFiles = fakeFiles({
      roots: {
        cache: {
          "telar/cargo-target-s-000804/CACHEDIR.TAG": validRootTag,
          "telar/cargo-target-s-000804/kept.bin": "preserve-me",
        },
      },
    });
    provisionCargoProofCache(plan, seat, { files: partialFiles, roots: powers.roots });
    expect(partialFiles.read("cache", "telar/cargo-target-s-000804/kept.bin")).toBe("preserve-me");
    expect(
      partialFiles.read("cache", "telar/cargo-target-s-000804/intermediates/CACHEDIR.TAG"),
    ).toBe(cargoCacheDirTag("telar", "s-000804", "intermediates"));
    expect(cacheRoot).toContain("cache");
  });
});
