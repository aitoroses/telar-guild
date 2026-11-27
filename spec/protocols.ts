// operator's work, as protocols: a lane holds plans and changes; a plan opens one change per ticket;
// a change goes from waiting to closed; each result gets three blind readings.
import {
  after,
  answer,
  anyOf,
  bind,
  check,
  children,
  contract,
  deliver,
  field,
  guide,
  message,
  open,
  openEach,
  protocol,
  toParent,
  verdict,
  type Path,
  type Reply,
} from "telar-proto/op/spec.ts";
import * as git from "telar-proto/std/git.ts";
import * as github from "telar-proto/std/github.ts";
import * as tickets from "telar-proto/std/tickets.ts";
import { write } from "./classes.ts";
import { architect, builder, lead, reviewer, user, verifier } from "./roles.ts";

// Case data.
const repo = field<git.Repo>("repo");
const branch = field<git.Branch>("branch");
const head = field<git.Sha>("head");
const pr = field<github.PrNumber>("pr");
const title = field<string>("title");
const spec = field<Path>("spec");
const blockedBy = field<readonly string[]>("blockedBy");
const worktreePath = field<Path>("path"); // where the change's worktree is, once made
const lane_ = field<string>("lane");

// operator binds the plugins' actions to its classes.
const worktree = bind(git.worktree, write);
const openDraft = bind(github.openDraft, write);
const markReady = bind(github.markReady, write);
const merge = bind(github.merge, write);
const readTickets = bind(tickets.read, write);
const checkout = bind(git.readWorktree, write);

// operator's own check: each lane knows what "seen in production" means for it.
const seenInProduction = check<{ repo: git.Repo; head: git.Sha }>("lane.seen-in-production");

// What each message must hold.
const result = contract<{ head: git.Sha; title: string }>("result", ["head", "title"]);
const findings = contract<{ verdict: string; notes: Path }>("findings", ["verdict", "notes"]);

export const reading = protocol({
  name: "reading",
  version: 2,
  states: ["opening", "reading", "delivered"],
  start: "opening",
  final: ["delivered"],
  steps: [
    // Each reader works in a checkout of its own at the head it reads, where it can run the checks.
    { from: "opening", to: "reading", then: [checkout({ repo, head })] },
    {
      from: "reading",
      to: "delivered",
      needs: [answer(findings)],
      then: [toParent(field("verdict"))],
      guide: guide`Read the change at ${head} cold, from the order, in ${worktreePath}: a checkout of it, yours alone. The builder's notes are not yours. A verdict that says it works needs a run there: say what you ran and what it printed; what you could not run is not proved.`,
    },
  ],
});

export const delivery = protocol({
  name: "delivery",
  version: 1,
  states: ["waiting", "design", "build", "result", "merged", "closed"],
  start: "waiting",
  final: ["closed"],
  children: [{ protocol: "reading" }],
  steps: [
    { from: "waiting", to: "design", needs: [after(blockedBy)] },
    {
      from: "design",
      to: "build",
      needs: [verdict(architect, "keep", "change")],
      then: [worktree({ repo, branch })],
      guide: guide`Shape ${title}: keep the design, or change it before anyone builds.`,
    },
    {
      from: "build",
      to: "result",
      needs: [message(builder, result)],
      then: [
        openDraft({ repo, branch, title }),
        open(reading, { for: architect, blind: true }),
        open(reading, { for: verifier, blind: true }),
        open(reading, { for: reviewer, blind: true }),
      ],
      guide: guide`Build ${title} on ${branch}, in this change's worktree only: ${worktreePath}. Commit there and send the head.`,
    },
    {
      from: "result",
      to: "build",
      needs: [
        children(reading, "delivered"),
        anyOf(verdict(architect, "change"), verdict(verifier, "not-proved"), verdict(reviewer, "findings")),
      ],
      bound: { rounds: 2, onLimit: lead },
      guide: guide`Answer every finding on ${pr}, or say why not.`,
    },
    {
      from: "result",
      to: "merged",
      needs: [
        children(reading, "delivered"),
        verdict(architect, "keep"),
        verdict(verifier, "proved"),
        verdict(reviewer, "ready"),
        github.prGreen({ pr, head }),
      ],
      then: [markReady({ pr }), merge({ pr, head })],
    },
    {
      // Only at the round limit: the lead owes this verdict there and nowhere else.
      from: "result",
      to: "merged",
      needs: [children(reading, "delivered"), verdict(lead, "merge-with-exceptions"), github.prGreen({ pr, head })],
      then: [markReady({ pr }), merge({ pr, head })],
      optional: true,
    },
    { from: "merged", to: "closed", needs: [seenInProduction({ repo, head })] },
  ],
});

export const plan = protocol({
  name: "plan",
  version: 1,
  states: ["received", "reviewing", "running", "done", "rejected"],
  start: "received",
  final: ["done", "rejected"],
  children: [{ protocol: "delivery" }],
  steps: [
    { from: "received", to: "reviewing", then: [readTickets({ spec })] },
    {
      from: "reviewing",
      to: "running",
      needs: [verdict(architect, "keep")],
      then: [openEach(delivery, field("tickets"))],
      guide: guide`Read the tickets of ${spec}: are the slices and their order right?`,
    },
    { from: "reviewing", to: "rejected", needs: [verdict(architect, "rethink")] },
    {
      from: "running",
      to: "done",
      needs: [children(delivery, "closed")],
      then: [deliver(guide`[op · ${lane_} · op] ${spec} is done: every change merged and seen in production.`)],
    },
  ],
});

const reply = contract<Reply>("reply", ["kind"]);

export const lane = protocol({
  name: "lane",
  version: 1,
  states: ["active", "closed"],
  start: "active",
  final: ["closed"],
  host: { role: lead, reply },
  children: [
    { protocol: "plan", openedBy: lead },
    { protocol: "delivery", openedBy: lead },
  ],
  steps: [{ from: "active", to: "closed", needs: [verdict(user, "yes")], optional: true }],
});
