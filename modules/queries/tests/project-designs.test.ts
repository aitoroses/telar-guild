import { expect, it } from "vitest";
import { projectDesigns } from "../index.ts";
import { contextTrail } from "./context-trail.ts";

it("recovers only closed builds of the requested project in close order", () => {
  const { db, open, close } = contextTrail();
  const design = {
    project: "alpha",
    title: "Keep one identity",
    repo: "service",
    summary: "Resolve names at the boundary",
    resultKind: "built",
    head: "abcd",
    invariants: ["Renaming keeps history"],
  };
  open("first", "outcome", design);
  open("second", "outcome", { ...design, specRef: "issue/1" });
  open("other", "outcome", { ...design, project: "beta" });
  open("unbuilt", "outcome", { ...design, resultKind: "already-met" });
  open("open", "outcome", design);
  open("parent", "outcome", { project: "alpha", title: design.title });
  open("withdrawn", "outcome", design);
  db.exec("UPDATE cases SET state='closed', phase='cancelled' WHERE id='withdrawn'");
  for (const id of ["second", "first", "unbuilt", "parent", "other"]) close(id);
  const read = (project: string) =>
    db
      .prepare(projectDesigns.sql)
      .all({ project })
      .map((row) => {
        const parsed = projectDesigns.row["~standard"].validate(row);
        if (!("value" in parsed)) throw new Error(JSON.stringify(parsed));
        return parsed.value;
      });
  expect(read("alpha")).toMatchObject([
    { case: "first", specRef: null, invariants: design.invariants, head: design.head },
    { case: "second", specRef: "issue/1", summary: design.summary },
  ]);
  expect(read("unknown")).toEqual([]);
});
