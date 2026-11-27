// The first real test: the User's desk orders a lane's lead; op opens the lane if needed, opens the
// lead's seat, and brings the answer back to the desk, citing the order.
import {
  contract,
  defineClass,
  deliver,
  field,
  guide,
  installation,
  message,
  path,
  protocol,
  role,
  runtime,
  verdict,
  type Reply,
} from "telar-proto/core/protocol";

/** This repo: the lead reads its spec and its judgment here. */
const repo = "/Users/aitoroses/code/personal/guild";
const sonnet = runtime("claude.personal2.sonnet", { account: "personal2", cap: 0.95 });

export const user = role("user", { seat: "human", verdicts: ["yes", "no"] });
export const lead = role("lead", {
  seat: { runtimes: [sonnet], fresh: "per-case", maxContext: 280_000, reads: [path(repo)] },
  judgment: path("/Users/aitoroses/code/personal/guild/roles/lead.md"),
});

const specChange = defineClass("spec-change", { requires: [verdict(user, "yes")] });

export const orderContract = contract<{ what: string; why: string; done: string }>("order", ["what", "why", "done"]);
const answer = contract<{ text: string }>("answer", ["text"]);
const reply = contract<Reply>("reply", ["kind"]);

const lane = field<string>("lane");
const requester = field<string>("requester");
const authority = field<string>("authority");
const what = field<string>("what");
const why = field<string>("why");
const done = field<string>("done");
const text = field<string>("text");
const about = field<string>("about");
const asker = field<string>("asker");

export const order = protocol({
  name: "order",
  version: 1,
  states: ["sent", "answered"],
  start: "sent",
  final: ["answered"],
  steps: [
    {
      from: "sent",
      to: "answered",
      needs: [message(lead, answer)],
      then: [deliver(guide`[op · ${lane} · lead] re: «${what}»\n\n${text}`)],
      guide: guide`Order from ${requester} (${authority}'s authority): ${what} Why: ${why} Done when: ${done} Answer with {"text": "..."}.`,
    },
  ],
});

/** A question from a seat of the lane; the User decides it, from the desk; the answer goes back to who asked. */
export const question = protocol({
  name: "question",
  version: 1,
  states: ["asked", "answered"],
  start: "asked",
  final: ["answered"],
  steps: [
    {
      from: "asked",
      to: "answered",
      needs: [message(user, answer)],
      then: [deliver(guide`[op · ${lane} · desk] re: «${what}»\n\n${text}`)],
      guide: guide`The ${asker} of lane ${lane} asks about ${about}: ${what} Answer with {"text": "..."}.`,
    },
  ],
});

export const laneCase = protocol({
  name: "lane",
  version: 1,
  states: ["active", "closed"],
  start: "active",
  final: ["closed"],
  host: { role: lead, reply },
  children: [{ protocol: "order" }, { protocol: "question" }],
  steps: [{ from: "active", to: "closed", needs: [verdict(user, "yes")], optional: true }],
});

export default installation({
  name: "first",
  governedBy: specChange,
  roles: [user, lead],
  root: laneCase,
  protocols: [laneCase, order, question],
  entry: { protocol: order, within: laneCase, contract: orderContract },
  asks: [{ about: "the order", from: [lead], protocol: question }],
});
