import { beforeAll, describe, expect, inject, it } from "vitest";
import { closeRuns, type ClosedRunsWorld } from "./lib/closed-runs-world.ts";
import { createHostScratch, isJsonRecord } from "./lib/host-harness.ts";

const scratch = createHostScratch("closed-investigation-costs-");

type Row = Readonly<Record<string, unknown>>;
const metadata = ["project", "role", "mode", "directed", "proposalCount"];

const costOf = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).filter(([key]) => !metadata.includes(key)));

const rowsOf = (stdout: string): readonly Row[] => {
  const parsed: unknown = JSON.parse(stdout);
  if (!isJsonRecord(parsed) || !Array.isArray(parsed["rows"])) throw new Error(stdout);
  return parsed["rows"].filter(isJsonRecord);
};

describe("guild host: closed-investigation-costs on a protocol-closed trail", () => {
  let world: ClosedRunsWorld;

  beforeAll(async () => {
    world = await closeRuns(inject("telarBin"), inject("checkedRoot"), scratch, "closed", 1);
  });

  const query = async (args: readonly string[], seat?: string): Promise<readonly Row[]> => {
    const res = await world.telar(["query", ...args, "--json"], seat);
    expect(res.status, `${res.stdout}\n${res.stderr}`).toBe(0);
    return rowsOf(res.stdout);
  };
  const batch = (seat?: string) => query(["closed-investigation-costs", "--limit", "0"], seat);
  const individual = async (run: string, seat?: string): Promise<Row | undefined> =>
    (await query(["investigation-cost", run], seat))[0];
  const differences = async (rows: readonly Row[], seat?: string): Promise<readonly string[]> => {
    const out: string[] = [];
    for (const row of rows) {
      const own = await individual(String(row["run"]), seat);
      if (JSON.stringify(own) !== JSON.stringify(costOf(row))) out.push(String(row["run"]));
    }
    return out;
  };

  it("lists exactly the visible closed runs, newest first, with their metadata", async () => {
    const rows = await batch(world.chief);
    expect(rows.map((row) => row["run"])).toEqual(world.closed.toSorted().toReversed());
    expect(rows.map((row) => [row["role"], row["directed"], row["proposalCount"]])).toEqual([
      ["gardener", 0, 0],
      ["retro", 0, 0],
      ["gardener", 1, 0],
    ]);
    expect(rows.every((row) => row["project"] === "storefront")).toBe(true);
  });

  it("equals investigation-cost field by field for every run", async () => {
    const rows = await batch(world.chief);
    expect(await differences(rows, world.chief)).toEqual([]);
  });

  it("shows a restricted reader exactly its own run, equal to the individual view", async () => {
    const visible = world.closed.slice(0, 1);
    const rows = await batch(world.blind);
    expect(rows.map((row) => row["run"])).toEqual(visible);
    expect(await differences(rows, world.blind)).toEqual([]);
    for (const hidden of world.closed.slice(1)) {
      expect(await individual(hidden, world.blind)).toBeUndefined();
    }
    expect((await batch(world.chief)).length).toBeGreaterThan(rows.length);
  });

  it("detects a tampered row and an unknown view still fails", async () => {
    const rows = await batch(world.chief);
    const tampered = rows.map((row, i) => (i === 0 ? { ...row, turns: 99 } : row));
    expect(await differences(tampered, world.chief)).toEqual([rows[0]?.["run"]]);
    const unknown = await world.telar(["query", "closed-investigation-cost", "--json"]);
    expect(unknown.status).not.toBe(0);
  });
});
