interface Entry {
  readonly id: string;
  readonly negative: boolean;
}
interface Report {
  readonly scenario: string;
  readonly roots: number;
  readonly worlds: number;
  readonly budgetHit: boolean;
  readonly violations: readonly object[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

async function inventory(): Promise<Entry[]> {
  const { call } = await import("../installation/installation.mjs");
  const entries: Entry[] = [];
  let reply: unknown = call({
    type: "call",
    id: "inventory",
    point: "install:test",
    args: { config: { name: "guild" }, stream: true },
  });
  for (;;) {
    if (!isRecord(reply) || reply["type"] !== "answer" || !isRecord(reply["value"])) {
      throw new Error(`install:test failed: ${JSON.stringify(reply)}`);
    }
    const { done, test } = reply["value"];
    if (done === true) break;
    const scenario = isRecord(test) ? test["scenario"] : undefined;
    const id = isRecord(scenario) ? scenario["id"] : undefined;
    if (typeof id !== "string" || id === "" || !isRecord(test)) {
      throw new Error("install:test returned a test without a scenario id");
    }
    entries.push({ id, negative: test["failsWith"] !== undefined });
    reply = call({ type: "call", id: "inventory", point: "install:test", args: { next: true } });
  }
  if (entries.length === 0) throw new Error("install:test returned no tests");
  return entries;
}

const SKIP = /^SKIPPED test (\d+) \((.+)\): must fail$/;

function asReport(line: string, depth: number): Report | undefined {
  let r: unknown;
  try {
    r = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (
    !isRecord(r) ||
    r["format"] !== "telar.explore.v1" ||
    typeof r["scenario"] !== "string" ||
    r["depth"] !== depth ||
    !isCount(r["roots"]) ||
    !isCount(r["worlds"]) ||
    typeof r["budgetHit"] !== "boolean" ||
    !Array.isArray(r["violations"]) ||
    !r["violations"].every(isRecord)
  ) {
    return undefined;
  }
  return {
    scenario: r["scenario"],
    roots: r["roots"],
    worlds: r["worlds"],
    budgetHit: r["budgetHit"],
    violations: r["violations"],
  };
}

function verify(out: string, expected: readonly Entry[] | undefined, depth: number) {
  const problems: string[] = [];
  const reports: Report[] = [];
  const want = new Map<string, number>();
  for (const e of expected ?? []) if (!e.negative) want.set(e.id, (want.get(e.id) ?? 0) + 1);
  const skipped = new Set<number>();
  const lines = out === "" ? [] : out.replace(/\n$/, "").split("\n");
  lines.forEach((line, n) => {
    const skip = SKIP.exec(line);
    if (skip) {
      const i = Number(skip[1]);
      if (expected?.[i]?.negative !== true || expected[i].id !== skip[2] || skipped.has(i)) {
        problems.push(`line ${n + 1}: skip is not a declared negative: ${line}`);
      }
      skipped.add(i);
      return;
    }
    const r = asReport(line, depth);
    if (r === undefined) {
      problems.push(
        `line ${n + 1}: not a telar.explore.v1 report at depth ${depth} or a declared skip`,
      );
      return;
    }
    reports.push(r);
    const left = want.get(r.scenario) ?? 0;
    if (left === 0)
      problems.push(`line ${n + 1}: report for ${r.scenario} is not in the inventory or repeats`);
    want.set(r.scenario, left - 1);
  });
  if (expected !== undefined) {
    for (const [id, left] of want)
      if (left > 0) problems.push(`missing ${left} report(s) for ${id}`);
    expected.forEach((e, i) => {
      if (e.negative && !skipped.has(i)) problems.push(`missing skip for negative ${i} (${e.id})`);
    });
  }
  return { reports, problems };
}

function readInventory(line: string): readonly Entry[] {
  const parsed: unknown = JSON.parse(line);
  if (isRecord(parsed) && typeof parsed["error"] === "string") throw new Error(parsed["error"]);
  if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("inventory is empty");
  return parsed.map((e): Entry => {
    if (!isRecord(e) || typeof e["id"] !== "string" || typeof e["negative"] !== "boolean") {
      throw new Error("inventory entry is malformed");
    }
    return { id: e["id"], negative: e["negative"] };
  });
}

function summarize(
  input: string,
  depth: number,
  elapsed: number,
  producerCode: number,
  inventoryCode: number,
) {
  const split = input.indexOf("\n");
  let expected: readonly Entry[] | undefined;
  const problems: string[] = [];
  try {
    expected = readInventory(input.slice(0, Math.max(split, 0)));
  } catch (err) {
    problems.push(`unverifiable inventory: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (inventoryCode !== 0) problems.push(`inventory process exited ${inventoryCode}`);
  const { reports, problems: found } = verify(input.slice(split + 1), expected, depth);
  problems.push(...found);
  const violations = reports.flatMap((r) =>
    r.violations.map((v) => JSON.stringify({ scenario: r.scenario, ...v })),
  );
  const sum = (f: (r: Report) => number) => reports.reduce((a, r) => a + f(r), 0);
  const summary = `explore depth ${depth}: ${elapsed} s, ${reports.length} scenarios, ${sum((r) => r.roots)} roots, ${sum((r) => r.worlds)} worlds, ${violations.length} violations, ${reports.filter((r) => r.budgetHit).length} budget hits`;
  if (problems.length > 0) {
    console.error(
      `explore output is incomplete or unverifiable (${problems.length}):\n${problems.slice(0, 20).join("\n")}`,
    );
    if (violations.length > 0) console.log(violations.join("\n"));
    process.exit(producerCode || 1);
  }
  console.log([summary, ...violations].join("\n"));
  process.exit(producerCode);
}

const [mode, depth, elapsed, producerCode, inventoryCode] = process.argv.slice(2);
if (mode === "inventory") {
  try {
    console.log(JSON.stringify(await inventory()));
  } catch (err) {
    console.log(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
  }
} else if (mode === "summary") {
  process.stdin.setEncoding("utf8");
  let input = "";
  for await (const chunk of process.stdin) input += String(chunk);
  summarize(input, Number(depth), Number(elapsed), Number(producerCode), Number(inventoryCode));
} else {
  console.error(
    "usage: explore-check.ts inventory | summary <depth> <elapsed> <producerCode> <inventoryCode>",
  );
  process.exit(2);
}
