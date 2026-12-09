import { execFileSync, spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, inject, it } from "vitest";

// Proof for the order "no dialogs: the runner redirects every provider question to Ask, and the
// dialog-to-consult relay is removed" (c-000481), written from the order before any build: a
// consult in asked gives its owner a waiting debt that the host tells. It drives the pinned telar
// host on an outside configuration with a fake bb on PATH. The architect is seated by bb; the
// lead and builder are manual. After the builder's Ask, one host pass tells the architect, and
// telar show as the architect lists the consult debt as waiting.

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const INSTALL_DIR = path.join(REPO_ROOT, "installation");
const SCRATCH = existsSync("/dev/shm") ? "/dev/shm" : tmpdir();

function checkpoint<T>(run: () => Promise<T>): () => Promise<T> {
  let ran: Promise<T> | undefined;
  return () => (ran ??= run());
}

interface TelarRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runTelar(
  args: readonly string[],
  cwd: string,
  home: string,
  env: Readonly<Record<string, string>>,
): Promise<TelarRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(inject("telarBin"), [...args], {
      cwd,
      env: { PATH: "/usr/bin:/bin", HOME: home, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (c: string) => (stdout += c));
    child.stderr.setEncoding("utf8").on("data", (c: string) => (stderr += c));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

const root = mkdtempSync(path.join(SCRATCH, "guild-consult-told-"));
const config = path.join(root, "acme");
const home = path.join(root, "home");
const binDir = path.join(root, "bin");
const logFile = path.join(root, "bb.log");
const stateFile = path.join(root, "bb-state.txt");
const origin = path.join(root, "origin");
const env = { PATH: `${binDir}:/usr/bin:/bin` };

function writeWorld(): void {
  mkdirSync(config, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  mkdirSync(origin, { recursive: true });
  cpSync(INSTALL_DIR, path.join(root, "installation"), { recursive: true });
  writeFileSync(stateFile, "active", "utf8");
  writeFileSync(logFile, "", "utf8");
  const gitEnv = {
    ...process.env,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Guild Test",
    GIT_AUTHOR_EMAIL: "guild@example.com",
    GIT_COMMITTER_NAME: "Guild Test",
    GIT_COMMITTER_EMAIL: "guild@example.com",
  };
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: origin, env: gitEnv });
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "initial"], {
    cwd: origin,
    env: gitEnv,
  });
  const fakeBb = path.join(binDir, "bb");
  writeFileSync(
    fakeBb,
    `#!/bin/sh
set -eu
LOG=${JSON.stringify(logFile)}
STATE=${JSON.stringify(stateFile)}
case "\${1:-} \${2:-}" in
  "project create") printf '{"id":"proj_fake_1"}\\n' ;;
  "thread spawn")
    cat >/dev/null
    printf 'SPAWN env=%s\\n' "\${TELAR_SEAT:-}" >> "$LOG"
    printf '{"id":"thread-1"}\\n'
    ;;
  "thread tell")
    printf 'TELL env=%s id=%s\\n' "\${TELAR_SEAT:-}" "$3" >> "$LOG"
    while IFS= read -r line || [ -n "$line" ]; do printf '  %s\\n' "$line" >> "$LOG"; done
    printf '{"ok":true}\\n'
    ;;
  "thread show")
    st="$(cat "$STATE")"
    printf '{"thread":{"id":"%s","projectId":"proj_fake_1","environmentId":"env_fake_1","providerId":"acp-claude","title":"telar acme","status":"%s","parentThreadId":null,"archivedAt":null,"deletedAt":null,"createdAt":1796035096770,"updatedAt":1796042070939,"runtime":{"displayStatus":"%s"}}}\\n' "$3" "$st" "$st"
    ;;
  "thread interactions") printf '[]\\n' ;;
  *) exit 0 ;;
esac
`,
  );
  chmodSync(fakeBb, 0o755);
  const team = {
    name: "acme",
    areas: [{ id: "web" }],
    projects: [
      {
        id: "storefront",
        area: "web",
        kinds: ["service"],
        repos: [
          {
            id: "storefront",
            remote: origin,
            defaultBranch: "main",
            idealPath: "storefront",
            ci: { _tag: "NotApplicable", reason: "local test repo" },
          },
        ],
        doneWhen: "the checkout flow passes its tests",
        productionReady: false,
      },
    ],
    initialCases: [
      {
        project: "storefront",
        title: "Ship checkout",
        doneWhen: "Checkout tests pass",
        subtraction: "Remove legacy cart helper.",
      },
    ],
    seating: {
      runner: "guild/runner/bb/1",
      roles: {
        area: { manual: true },
        "chief-of-staff": { manual: true },
        lead: { manual: true },
        builder: { manual: true },
        user: { manual: true },
      },
    },
  };
  writeFileSync(
    path.join(config, "telar.config.ts"),
    `import { guild } from "../installation/installation.mjs";

export default guild.config(${JSON.stringify(team, null, 2)});
`,
  );
}

const hostOnce = async (): Promise<void> => {
  const pass = await runTelar(["host", "--once"], config, home, env);
  expect(pass.status, pass.stderr).toBe(0);
};

async function seatOf(role: string): Promise<string> {
  const c = await runTelar(["case", "c-000002", "--json"], config, home, env);
  expect(c.status, c.stderr).toBe(0);
  const view: unknown = JSON.parse(c.stdout);
  const waitingOn: readonly unknown[] =
    isRec(view) && Array.isArray(view["waitingOn"])
      ? (view["waitingOn"] as readonly unknown[])
      : [];
  const found = waitingOn.find((w) => isRec(w) && w["role"] === role);
  if (!isRec(found) || typeof found["seat"] !== "string") {
    throw new Error(`no ${role} seat on c-000002: ${c.stdout}`);
  }
  return found["seat"];
}

async function answerAs(seat: string, caseId: string, name: string, payload: object) {
  const file = path.join(root, `${name}.json`);
  writeFileSync(file, JSON.stringify(payload));
  const res = await runTelar(["answer", caseId, file], config, home, {
    ...env,
    TELAR_SEAT: `acme/${seat}`,
  });
  expect(res.status, `${name}: ${res.stderr}${res.stdout}`).toBe(0);
}

function isRec(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Every object in a JSON value that carries `case` and `shape`, wherever telar show nests it. */
function debtsIn(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  if (Array.isArray(value)) return value.flatMap(debtsIn);
  if (!isRec(value)) return [];
  const rec = value;
  const self = typeof rec["case"] === "string" && typeof rec["shape"] === "string" ? [rec] : [];
  return [...self, ...Object.values(rec).flatMap(debtsIn)];
}

describe("c-000481 proof: a consult in asked gives its owner a waiting debt the host tells", () => {
  beforeAll(async () => {
    writeWorld();
    const updated = await runTelar(["update"], config, home, env);
    expect(updated.status, updated.stderr).toBe(0);
    const checked = await runTelar(["check"], config, home, env);
    expect(checked.status, checked.stderr).toBe(0);
  });

  const architectSeated = checkpoint(async () => {
    await hostOnce();
    return seatOf("architect");
  });
  it("seats the architect through bb on the first host pass", async () => {
    await architectSeated();
  });

  const designed = checkpoint(async () => {
    const architect = await architectSeated();
    await answerAs(architect, "c-000002", "design", {
      _tag: "Design",
      decisions: [],
      summary: "Short design",
      removes: "Legacy helper",
      plan: [{ title: "Step 1", estLines: 10 }],
      estimatedLines: 10,
      sizeReference: {
        pr: {
          kind: "pull-request",
          id: "488",
          title: "Merged PR 488 of the same kind",
        },
        prodLines: 112,
        sameKind: "Same kind of change within existing module boundaries",
      },
      changeKind: "same-shape",
      invariants: ["Existing behavior outside the change stays the same"],
      outOfScope: [],
    });
    await hostOnce();
    return architect;
  });
  it("records the architect's design", async () => {
    await designed();
  });

  const building = checkpoint(async () => {
    const architect = await designed();
    await answerAs(await seatOf("lead"), "c-000002", "go", { _tag: "Go", decisions: [] });
    await hostOnce();
    return { architect, builder: await seatOf("builder") };
  });
  it("walks the outcome to building on the lead's go", async () => {
    await building();
  });

  const asked = checkpoint(async () => {
    const seats = await building();
    await answerAs(seats.builder, "c-000002", "ask", {
      _tag: "Ask",
      questions: [
        {
          id: "q1",
          prompt: "Speed up the slow guide script, or raise its test timeout?",
          options: [
            { label: "Speed up the script", detail: "Shorten what the slow test runs" },
            { label: "Raise the timeout", detail: "Give the slow test a longer limit" },
          ],
          multiSelect: false,
        },
      ],
    });
    return seats;
  });
  it("records the builder's Ask, which names no provider dialog", async () => {
    await asked();
  });

  it("tells the architect on the next host pass and shows the consult debt as waiting", async () => {
    const { architect } = await asked();
    writeFileSync(stateFile, "idle", "utf8");
    const before = readFileSync(logFile, "utf8").length;
    await hostOnce();
    const passLog = readFileSync(logFile, "utf8").slice(before);
    expect(passLog).toContain(`TELL env=acme/${architect} `);
    expect(passLog).toContain("consult-answer");

    const shown = await runTelar(["show", "--json"], config, home, {
      ...env,
      TELAR_SEAT: `acme/${architect}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    const consultDebts = debtsIn(JSON.parse(shown.stdout)).filter(
      (d) => d["shape"] === "consult-answer",
    );
    expect(consultDebts.length, shown.stdout).toBeGreaterThan(0);
    expect(
      consultDebts.every((d) => d["waiting"] === true),
      shown.stdout,
    ).toBe(true);
  });

  it("still wakes the architect to close the consult after the builder withdraws its Ask", async () => {
    const { architect, builder } = await asked();
    await answerAs(builder, "c-000002", "withdraw-ask-1", {
      _tag: "Withdraw",
      resolution: "Settled locally, returning outcome to building",
    });
    // Open a second consult and immediately withdraw the Ask before any host pass sees it:
    // under telar 5.0's single-wake Turn rule, the architect has not yet been woken for this
    // consult, so the next host pass must still wake the architect to close it.
    await answerAs(builder, "c-000002", "ask-2", {
      _tag: "Ask",
      questions: [
        {
          id: "q2",
          prompt: "Keep the retry helper or inline it?",
          options: [
            { label: "Keep it", detail: "Reuse the shared helper" },
            { label: "Inline it", detail: "Keep one caller simple" },
          ],
          multiSelect: false,
        },
      ],
    });
    await answerAs(builder, "c-000002", "withdraw-ask-2", {
      _tag: "Withdraw",
      resolution: "Settled locally, leaving the consult for its owner to close",
    });
    writeFileSync(stateFile, "idle", "utf8");
    const before = readFileSync(logFile, "utf8").length;
    await hostOnce();
    const passLog = readFileSync(logFile, "utf8").slice(before);
    expect(passLog).toContain(`TELL env=acme/${architect} `);
    expect(passLog).toContain("consult-answer");

    const shown = await runTelar(["show", "--json"], config, home, {
      ...env,
      TELAR_SEAT: `acme/${architect}`,
    });
    expect(shown.status, shown.stderr).toBe(0);
    const consultDebts = debtsIn(JSON.parse(shown.stdout)).filter(
      (d) => d["shape"] === "consult-answer",
    );
    expect(consultDebts.length, shown.stdout).toBeGreaterThan(0);
    expect(
      consultDebts.every((d) => d["waiting"] === true),
      shown.stdout,
    ).toBe(true);
  });
});
