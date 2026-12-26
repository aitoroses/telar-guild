import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import {
  baseInvestigationSql,
  compareParity,
  pricedTrail,
} from "./lib/compare-investigation-cost.ts";

it("investigation-cost returns the same priced fields as origin/main for every closed run", () => {
  const db = new DatabaseSync(":memory:");
  pricedTrail(db, 400);
  const report = compareParity(db, baseInvestigationSql());
  db.close();
  expect(report).toMatchObject({ runs: 12, priced: 12, batchRows: 12, differences: [] });
});
