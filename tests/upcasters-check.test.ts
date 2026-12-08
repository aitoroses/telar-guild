import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { defineUpcaster, type AnyUpcaster, type TelarSpecV1 } from "telar/spec";
import { describe, expect, it } from "vitest";
import { checkUpcasters, type ProtocolDataBaseline } from "../lint/check-upcasters.ts";
import { testConfig } from "../modules/config/index.ts";
import { GUILD_UPCASTERS, guildInstallation } from "../modules/protocols/index.ts";

const ROOT = path.resolve(import.meta.dirname, "..");

type Rec = Record<string, unknown>;

const isRec = (value: unknown): value is Rec =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSpec = (value: unknown): value is TelarSpecV1 =>
  isRec(value) && isRec(value["protocols"]) && isRec(value["schemas"]);

const isStrs = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((x) => typeof x === "string");

const isBaseline = (value: unknown): value is ProtocolDataBaseline =>
  isRec(value) &&
  Object.values(value).every(
    (entry) => isRec(entry) && isStrs(entry["required"]) && isStrs(entry["upcasted"]),
  );

function cloneSpec(spec: TelarSpecV1): TelarSpecV1 {
  const copy: unknown = JSON.parse(JSON.stringify(spec));
  if (!isSpec(copy)) {
    throw new Error("expected compiled TelarSpecV1");
  }
  return copy;
}

function readCommittedBaseline(): ProtocolDataBaseline {
  const raw: unknown = JSON.parse(
    fs.readFileSync(path.join(ROOT, "lint/protocol-data-baseline.json"), "utf8"),
  );
  if (!isBaseline(raw)) throw new Error("invalid baseline json");
  return raw;
}

function cloneBaseline(
  baseline: ProtocolDataBaseline,
): Record<string, { required: string[]; upcasted: string[] }> {
  const out: Record<string, { required: string[]; upcasted: string[] }> = {};
  for (const [k, v] of Object.entries(baseline)) {
    out[k] = { required: [...v.required], upcasted: [...v.upcasted] };
  }
  return out;
}

function compiledPair(): readonly TelarSpecV1[] {
  return [guildInstallation(testConfig()), guildInstallation(testConfig({ federation: true }))];
}

function withTempGitRepo(run: (dir: string) => void): void {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "guild-upcasters-check-"));
  try {
    const git = (args: readonly string[]): void => {
      execFileSync("git", [...args], { cwd: dir, stdio: "pipe" });
    };
    git(["init", "-q"]);
    git(["config", "user.email", "test@example.com"]);
    git(["config", "user.name", "Test"]);
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

describe("lint/check-upcasters", () => {
  it("passes on the committed baseline and current compiled specs", () => {
    expect(checkUpcasters({ rootDir: ROOT, base: "" })).toEqual([]);
  });

  it("fails on the awaits addition on escalation and consult when their upcasters are missing", () => {
    const specs = compiledPair().map((spec) => {
      const copy = cloneSpec(spec);
      for (const name of ["escalation", "consult"] as const) {
        const proto = copy.protocols[name];
        if (proto !== undefined) {
          const { upcaster: _dropped, ...rest } = proto;
          (copy.protocols as Record<string, unknown>)[name] = rest;
        }
      }
      return copy;
    });
    const findings = checkUpcasters({
      rootDir: ROOT,
      specs,
      upcasters: GUILD_UPCASTERS,
      base: "",
    });
    expect(findings.some((f) => f.protocol === "escalation" && /upcaster/i.test(f.message))).toBe(
      true,
    );
    expect(findings.some((f) => f.protocol === "consult" && /upcaster/i.test(f.message))).toBe(
      true,
    );
  });

  it("fails when a protocol adds an unlisted required field even if it has an engine default", () => {
    const specs = compiledPair().map((spec) => {
      const copy = cloneSpec(spec);
      const consult = copy.protocols["consult"];
      const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
      if (consult !== undefined && consultData?.kind === "struct") {
        (consultData.fields as Record<string, unknown>)["probe"] = {
          schema: { kind: "array", item: { kind: "string" } },
        };
        if (consult.engineManagedFields !== undefined) {
          (consult.engineManagedFields as Record<string, unknown>)["probe"] = { default: [] };
        }
      }
      return copy;
    });
    const findings = checkUpcasters({ rootDir: ROOT, specs, base: "" });
    expect(
      findings.some(
        (f) =>
          f.protocol === "consult" && f.message.includes('"probe"') && /upcaster/i.test(f.message),
      ),
    ).toBe(true);
  });

  it("passes when a protocol adds a new optional field", () => {
    const specs = compiledPair().map((spec) => {
      const copy = cloneSpec(spec);
      const consult = copy.protocols["consult"];
      const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
      if (consultData?.kind === "struct") {
        (consultData.fields as Record<string, unknown>)["optionalProbe"] = {
          schema: { kind: "string" },
          optional: true,
        };
      }
      return copy;
    });
    expect(checkUpcasters({ rootDir: ROOT, specs, base: "" })).toEqual([]);
  });

  it("fails when a declared upcaster is stale (leaves an upcasted field undefined, mutates a seed key, or is not idempotent)", () => {
    const baseSpecs = compiledPair();
    const baseline = cloneBaseline(readCommittedBaseline());

    // 1. Stale upcaster leaving newly upcasted field undefined
    const staleSpecs = baseSpecs.map((spec) => {
      const copy = cloneSpec(spec);
      const consult = copy.protocols["consult"];
      const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
      if (consultData?.kind === "struct") {
        (consultData.fields as Record<string, unknown>)["extraRequired"] = {
          schema: { kind: "string" },
        };
      }
      return copy;
    });
    const staleBaseline = cloneBaseline(baseline);
    staleBaseline["consult"] = {
      required: [...(staleBaseline["consult"]?.required ?? [])],
      upcasted: ["awaits", "extraRequired"],
    };
    const staleFindings = checkUpcasters({
      rootDir: ROOT,
      specs: staleSpecs,
      baseline: staleBaseline,
      base: "",
    });
    expect(
      staleFindings.some(
        (f) =>
          f.protocol === "consult" &&
          f.message.includes('"extraRequired"') &&
          /undefined/i.test(f.message),
      ),
    ).toBe(true);

    // 2. Mutating a pre-existing seed key
    const mutatingConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => ({ data: { ...data, project: "mutated", awaits: [] } }),
    });
    const mutFindings = checkUpcasters({
      rootDir: ROOT,
      specs: baseSpecs,
      upcasters: GUILD_UPCASTERS.map((u) =>
        u.id === "guild/upcaster/consult/1" ? mutatingConsult : u,
      ),
      base: "",
    });
    expect(mutFindings.some((f) => f.protocol === "consult" && /mutated/i.test(f.message))).toBe(
      true,
    );

    // 3. Non-idempotent upcaster
    let calls = 0;
    const flakyConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => {
        calls += 1;
        return { data: { ...data, awaits: calls === 1 ? [] : ["c-000002"] } };
      },
    });
    const idemFindings = checkUpcasters({
      rootDir: ROOT,
      specs: baseSpecs,
      upcasters: GUILD_UPCASTERS.map((u) =>
        u.id === "guild/upcaster/consult/1" ? flakyConsult : u,
      ),
      base: "",
    });
    expect(
      idemFindings.some((f) => f.protocol === "consult" && /idempotent/i.test(f.message)),
    ).toBe(true);
  });

  it("fails when a protocol declares an upcaster id not registered in GUILD_UPCASTERS", () => {
    const findings = checkUpcasters({
      rootDir: ROOT,
      specs: compiledPair(),
      upcasters: GUILD_UPCASTERS.filter((u) => u.id !== "guild/upcaster/consult/1"),
      base: "",
    });
    expect(findings.some((f) => f.protocol === "consult" && /unregistered/i.test(f.message))).toBe(
      true,
    );
  });

  it("rejects an upcaster that populates an upcasted field with the wrong schema type (F1)", () => {
    const wrongTypeConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => ({ data: { ...data, awaits: false } }),
    });
    const findings = checkUpcasters({
      rootDir: ROOT,
      specs: compiledPair(),
      upcasters: GUILD_UPCASTERS.map((u) =>
        u.id === "guild/upcaster/consult/1" ? wrongTypeConsult : u,
      ),
      base: "",
    });
    expect(
      findings.some(
        (f) =>
          f.protocol === "consult" &&
          /schema-invalid/i.test(f.message) &&
          /awaits.*expected array/i.test(f.message),
      ),
    ).toBe(true);
  });

  it("rejects an upcaster that overwrites an existing earlier-migrated upcasted field (F2)", () => {
    // 1. Overwriting awaits on a future multi-field migration (awaits already non-empty, probe missing)
    const specsWithProbe = compiledPair().map((spec) => {
      const copy = cloneSpec(spec);
      const consult = copy.protocols["consult"];
      const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
      if (consultData?.kind === "struct") {
        (consultData.fields as Record<string, unknown>)["probe"] = { schema: { kind: "boolean" } };
      }
      return copy;
    });
    const nextBaseline = cloneBaseline(readCommittedBaseline());
    nextBaseline["consult"] = {
      required: [...(nextBaseline["consult"]?.required ?? [])],
      upcasted: ["awaits", "probe"],
    };
    const clobberingConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => ({ data: { ...data, awaits: [], probe: false } }),
    });
    const findings = checkUpcasters({
      rootDir: ROOT,
      specs: specsWithProbe,
      baseline: nextBaseline,
      upcasters: GUILD_UPCASTERS.map((u) =>
        u.id === "guild/upcaster/consult/1" ? clobberingConsult : u,
      ),
      base: "",
    });
    expect(
      findings.some(
        (f) => f.protocol === "consult" && /mutated pre-existing field "awaits"/i.test(f.message),
      ),
    ).toBe(true);

    // 2. Also catches unconditionally resetting awaits on the current single-field baseline
    const resettingConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => ({ data: { ...data, awaits: [] } }),
    });
    const singleFindings = checkUpcasters({
      rootDir: ROOT,
      specs: compiledPair(),
      upcasters: GUILD_UPCASTERS.map((u) =>
        u.id === "guild/upcaster/consult/1" ? resettingConsult : u,
      ),
      base: "",
    });
    expect(
      singleFindings.some(
        (f) => f.protocol === "consult" && /mutated pre-existing field "awaits"/i.test(f.message),
      ),
    ).toBe(true);

    // 3. Also catches overwriting an existing optional field (e.g. awaitReason)
    const clobberingOptionalConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => ({
        data: {
          ...data,
          ...(data["awaits"] === undefined ? { awaits: [] } : {}),
          ...(data["awaitReason"] !== undefined ? { awaitReason: "overwritten" } : {}),
        },
      }),
    });
    const optionalFindings = checkUpcasters({
      rootDir: ROOT,
      specs: compiledPair(),
      upcasters: GUILD_UPCASTERS.map((u) =>
        u.id === "guild/upcaster/consult/1" ? clobberingOptionalConsult : u,
      ),
      base: "",
    });
    expect(
      optionalFindings.some(
        (f) =>
          f.protocol === "consult" && /mutated pre-existing field "awaitReason"/i.test(f.message),
      ),
    ).toBe(true);
  });

  it("synthesizes schema-valid seeds for bounded fields like maxLength 1 strings and bounded numbers (F4)", () => {
    const specsWithBounded = compiledPair().map((spec) => {
      const copy = cloneSpec(spec);
      const consult = copy.protocols["consult"];
      const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
      if (consultData?.kind === "struct") {
        (consultData.fields as Record<string, unknown>)["probe"] = {
          schema: { kind: "string", nonEmpty: true, maxLength: 1 },
        };
        (consultData.fields as Record<string, unknown>)["score"] = {
          schema: { kind: "number", exclusiveMin: 0, exclusiveMax: 1 },
        };
      }
      return copy;
    });
    const boundedBaseline = cloneBaseline(readCommittedBaseline());
    boundedBaseline["consult"] = {
      required: [...(boundedBaseline["consult"]?.required ?? [])],
      upcasted: ["awaits", "probe", "score"],
    };
    const validBoundedConsult: AnyUpcaster = defineUpcaster({
      id: "guild/upcaster/consult/1",
      upcast: ({ data }) => ({
        data: {
          ...data,
          ...(data["awaits"] === undefined ? { awaits: [] } : {}),
          ...(data["probe"] === undefined ? { probe: "x" } : {}),
          ...(data["score"] === undefined ? { score: 0.5 } : {}),
        },
      }),
    });
    expect(
      checkUpcasters({
        rootDir: ROOT,
        specs: specsWithBounded,
        baseline: boundedBaseline,
        upcasters: GUILD_UPCASTERS.map((u) =>
          u.id === "guild/upcaster/consult/1" ? validBoundedConsult : u,
        ),
        base: "",
      }),
    ).toEqual([]);
  });

  it("defaults local runs with no UPCASTER_BASE to the merge-base with origin/main when present (F3)", () => {
    const committed = readCommittedBaseline();
    const specs = compiledPair();
    const prevEnv = process.env["UPCASTER_BASE"];
    delete process.env["UPCASTER_BASE"];
    try {
      withTempGitRepo((dir) => {
        const baselineRel = "lint/protocol-data-baseline.json";
        const baselineAbs = path.join(dir, baselineRel);
        fs.mkdirSync(path.dirname(baselineAbs), { recursive: true });
        fs.writeFileSync(baselineAbs, `${JSON.stringify(committed, null, 2)}\n`);
        execFileSync("git", ["add", baselineRel], { cwd: dir, stdio: "pipe" });
        execFileSync("git", ["commit", "-q", "-m", "main base"], { cwd: dir, stdio: "pipe" });
        execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], {
          cwd: dir,
          stdio: "pipe",
        });

        // Adding a required field to `required` on a branch off origin/main fails even with no `base` option/env
        const addedRequired = cloneBaseline(committed);
        addedRequired["consult"] = {
          required: [...(addedRequired["consult"]?.required ?? []), "probe"].toSorted(),
          upcasted: [...(addedRequired["consult"]?.upcasted ?? [])],
        };
        const specsWithProbe = specs.map((spec) => {
          const copy = cloneSpec(spec);
          const consult = copy.protocols["consult"];
          const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
          if (consultData?.kind === "struct") {
            (consultData.fields as Record<string, unknown>)["probe"] = {
              schema: { kind: "boolean" },
            };
          }
          return copy;
        });
        fs.writeFileSync(baselineAbs, `${JSON.stringify(addedRequired, null, 2)}\n`);
        const findings = checkUpcasters({ rootDir: dir, specs: specsWithProbe });
        expect(
          findings.some(
            (f) => f.protocol === "consult" && /Cannot add "probe" to "required"/i.test(f.message),
          ),
        ).toBe(true);
      });
    } finally {
      if (prevEnv !== undefined) process.env["UPCASTER_BASE"] = prevEnv;
    }
  });

  it("enforces UPCASTER_BASE monotonicity for existing protocols while allowing new protocols and shrinking required", () => {
    const committed = readCommittedBaseline();
    const specs = compiledPair();

    withTempGitRepo((dir) => {
      const baselineRel = "lint/protocol-data-baseline.json";
      const baselineAbs = path.join(dir, baselineRel);
      fs.mkdirSync(path.dirname(baselineAbs), { recursive: true });

      // Commit 1: initial baseline
      fs.writeFileSync(baselineAbs, `${JSON.stringify(committed, null, 2)}\n`);
      execFileSync("git", ["add", baselineRel], { cwd: dir, stdio: "pipe" });
      execFileSync("git", ["commit", "-q", "-m", "base"], { cwd: dir, stdio: "pipe" });

      // Adding a new field to `required` on an existing protocol must fail against HEAD
      const addedRequired = cloneBaseline(committed);
      const consultRequired = [...(addedRequired["consult"]?.required ?? []), "probe"].toSorted();
      addedRequired["consult"] = {
        required: consultRequired,
        upcasted: [...(addedRequired["consult"]?.upcasted ?? [])],
      };
      const specsWithProbe = specs.map((spec) => {
        const copy = cloneSpec(spec);
        const consult = copy.protocols["consult"];
        const consultData = consult === undefined ? undefined : copy.schemas[consult.data];
        if (consultData?.kind === "struct") {
          (consultData.fields as Record<string, unknown>)["probe"] = {
            schema: { kind: "string" },
          };
        }
        return copy;
      });
      fs.writeFileSync(baselineAbs, `${JSON.stringify(addedRequired, null, 2)}\n`);
      const monoFindings = checkUpcasters({
        rootDir: dir,
        specs: specsWithProbe,
        base: "HEAD",
      });
      expect(
        monoFindings.some(
          (f) => f.protocol === "consult" && /Cannot add "probe" to "required"/i.test(f.message),
        ),
      ).toBe(true);

      // Adding a brand-new protocol with initial `required` fields must pass against HEAD
      const withNewProto: Record<string, { required: string[]; upcasted: string[] }> = {};
      for (const key of [...Object.keys(committed), "zebra"].toSorted()) {
        if (key === "zebra") {
          withNewProto[key] = { required: ["name"], upcasted: [] };
        } else {
          const entry = committed[key];
          if (entry !== undefined) {
            withNewProto[key] = { required: [...entry.required], upcasted: [...entry.upcasted] };
          }
        }
      }
      const specsWithZebra = specs.map((spec) => {
        const copy = cloneSpec(spec);
        (copy.schemas as Record<string, unknown>)["zebra-data"] = {
          kind: "struct",
          fields: { name: { schema: { kind: "string" } } },
        };
        const areaProto = copy.protocols["area"];
        if (areaProto !== undefined) {
          (copy.protocols as Record<string, unknown>)["zebra"] = {
            ...areaProto,
            data: "zebra-data",
          };
        }
        return copy;
      });
      fs.writeFileSync(baselineAbs, `${JSON.stringify(withNewProto, null, 2)}\n`);
      expect(
        checkUpcasters({
          rootDir: dir,
          specs: specsWithZebra,
          base: "HEAD",
        }),
      ).toEqual([]);

      // Removing/relaxing a field from `required` (making it optional) must pass against HEAD
      const shrunk = cloneBaseline(committed);
      shrunk["hold"] = { required: ["after", "title"], upcasted: [] };
      const specsWithRelaxedHold = specs.map((spec) => {
        const copy = cloneSpec(spec);
        const hold = copy.protocols["hold"];
        const holdData = hold === undefined ? undefined : copy.schemas[hold.data];
        if (holdData?.kind === "struct") {
          (holdData.fields as Record<string, unknown>)["note"] = {
            schema: { kind: "string" },
            optional: true,
          };
        }
        return copy;
      });
      fs.writeFileSync(baselineAbs, `${JSON.stringify(shrunk, null, 2)}\n`);
      expect(
        checkUpcasters({
          rootDir: dir,
          specs: specsWithRelaxedHold,
          base: "HEAD",
        }),
      ).toEqual([]);
    });
  });

  it("skips monotonicity cleanly when UPCASTER_BASE predates the baseline file", () => {
    withTempGitRepo((dir) => {
      fs.writeFileSync(path.join(dir, "README.md"), "# test\n");
      execFileSync("git", ["add", "README.md"], { cwd: dir, stdio: "pipe" });
      execFileSync("git", ["commit", "-q", "-m", "initial without baseline"], {
        cwd: dir,
        stdio: "pipe",
      });

      const baselineRel = "lint/protocol-data-baseline.json";
      const baselineAbs = path.join(dir, baselineRel);
      fs.mkdirSync(path.dirname(baselineAbs), { recursive: true });
      fs.writeFileSync(baselineAbs, `${JSON.stringify(readCommittedBaseline(), null, 2)}\n`);

      expect(
        checkUpcasters({
          rootDir: dir,
          specs: compiledPair(),
          base: "HEAD",
        }),
      ).toEqual([]);
    });
  });
});
