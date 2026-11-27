// operator's work in the sandbox: the same lane, plan, delivery and readings, every role on sonnet in
// this Mac's sandbox host, and an order from the desk opens a plan in a lane. For trying op end to end.
import { contract, field, installation, path, role, runtime } from "telar-proto/core/protocol";
import { specChange } from "./lib/classes.ts";
import { delivery, lane, plan, reading } from "./lib/protocols.ts";

const sonnet = runtime("claude.sandbox.sonnet", { account: "personal2", cap: 0.95 });
const repo = field<string>("repo");
const worktree = field<string>("path");

export const user = role("user", { seat: "human", verdicts: ["yes", "no"] });
export const lead = role("lead", {
  seat: { runtimes: [sonnet], fresh: "per-case", reads: [repo] },
  verdicts: ["merge-with-exceptions", "cancel"],
  judgment: path("/Users/aitoroses/code/personal/guild/roles/lead.md"),
});
export const architect = role("architect", {
  seat: { runtimes: [sonnet], fresh: "per-case", reads: [repo], cwd: worktree },
  verdicts: ["keep", "change", "rethink"],
});
export const builder = role("builder", {
  seat: { runtimes: [sonnet], fresh: "per-round", reads: [worktree], cwd: worktree },
});
export const verifier = role("verifier", {
  seat: { runtimes: [sonnet], fresh: "per-case", reads: [repo], cwd: worktree },
  verdicts: ["proved", "not-proved"],
});
export const reviewer = role("reviewer", {
  seat: { runtimes: [sonnet], fresh: "per-case", reads: [repo], cwd: worktree },
  verdicts: ["ready", "findings"],
});

const orderContract = contract<{ spec: string; repo: string }>("order", ["spec", "repo"]);

export default installation({
  name: "sandbox",
  governedBy: specChange,
  roles: [user, lead, architect, builder, verifier, reviewer],
  root: lane,
  protocols: [lane, plan, delivery, reading],
  entry: { protocol: plan, within: lane, contract: orderContract },
});
