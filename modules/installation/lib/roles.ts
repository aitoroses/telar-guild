// operator's roles. The judgment file holds only judgment; procedure lives in the guides.
import { field, path, role } from "telar-proto/core/protocol";

/** A case's worktree, once it has one: where builders and readers work. */
const worktree = field<string>("path");
import { codex, gemini, primary } from "./accounts.ts";

export const user = role("user", { seat: "human", verdicts: ["yes", "no"] });

export const lead = role("lead", {
  seat: { runtimes: [primary], fresh: "per-case", maxContext: 280_000 },
  verdicts: ["merge-with-exceptions", "cancel"],
  judgment: path("roles/lead.md"),
});
export const architect = role("architect", {
  seat: { runtimes: [primary], fresh: "per-case", cwd: worktree },
  verdicts: ["keep", "change", "rethink"],
  judgment: path("roles/architect.md"),
});
export const builder = role("builder", {
  seat: { runtimes: [primary, gemini], fresh: "per-round", maxContext: 280_000, cwd: worktree },
  judgment: path("craft.md"),
});
export const verifier = role("verifier", {
  seat: { runtimes: [codex], fresh: "per-case", cwd: worktree },
  verdicts: ["proved", "not-proved"],
  judgment: path("craft.md"),
});
export const reviewer = role("reviewer", {
  seat: { runtimes: [codex], fresh: "per-case", cwd: worktree },
  verdicts: ["ready", "findings"],
  judgment: path("craft.md"),
});
