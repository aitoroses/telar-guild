// A lead with a helper: the desk orders the lead; the lead hands the helper a task; the helper's
// questions go to the lead, not to the User; the helper's result comes back to the lead.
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

const repo = "/Users/aitoroses/code/personal/guild";
const sonnet = runtime("claude.personal2.sonnet", { account: "personal2", cap: 0.95 });

export const user = role("user", { seat: "human", verdicts: ["yes", "no"] });
export const lead = role("lead", {
  seat: { runtimes: [sonnet], fresh: "per-case", maxContext: 280_000, reads: [path(repo)] },
  judgment: path(`${repo}/roles/lead.md`),
});
export const helper = role("helper", {
  seat: { runtimes: [sonnet], fresh: "per-case", reads: [path(repo)] },
});

const specChange = defineClass("spec-change", { requires: [verdict(user, "yes")] });
export const orderContract = contract<{ what: string; why: string; done: string }>("order", ["what", "why", "done"]);
const answer = contract<{ text: string }>("answer", ["text"]);
const result = contract<{ text: string }>("result", ["text"]);
const reply = contract<Reply>("reply", ["kind"]);

const lane = field<string>("lane");
const requester = field<string>("requester");
const authority = field<string>("authority");
const what = field<string>("what");
const why = field<string>("why");
const done = field<string>("done");
const text = field<string>("text");
const task = field<string>("task");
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
      guide: guide`Order from ${requester} (${authority}'s authority): ${what} Why: ${why} Done when: ${done} You may hand parts to a helper with op open task. Answer with {"text": "..."}.`,
    },
  ],
});

/** Work the lead hands to a helper; the result goes back to the lead. */
const taskContract = contract<{ task: string }>("task", ["task"]);
export const taskCase = protocol({
  name: "task",
  opens: taskContract,
  version: 1,
  states: ["assigned", "done"],
  start: "assigned",
  final: ["done"],
  steps: [
    {
      from: "assigned",
      to: "done",
      needs: [message(helper, result)],
      then: [deliver(guide`[op · ${lane} · helper] re: «${task}»\n\n${text}`)],
      guide: guide`Task from the lead of lane ${lane}: ${task} Answer with {"text": "..."}.`,
    },
  ],
});

/** A helper's question; the lead decides it. */
export const toLead = protocol({
  name: "question to the lead",
  version: 1,
  states: ["asked", "answered"],
  start: "asked",
  final: ["answered"],
  steps: [
    {
      from: "asked",
      to: "answered",
      needs: [message(lead, answer)],
      then: [deliver(guide`[op · ${lane} · lead] re: «${what}»\n\n${text}`)],
      guide: guide`The ${asker} asks about ${about}: ${what} Answer with {"text": "..."}.`,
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
  children: [{ protocol: "order" }, { protocol: "task", openedBy: lead }],
  steps: [{ from: "active", to: "closed", needs: [verdict(user, "yes")], optional: true }],
});

export default installation({
  name: "team",
  governedBy: specChange,
  roles: [user, lead, helper],
  root: laneCase,
  protocols: [laneCase, order, taskCase, toLead],
  entry: { protocol: order, within: laneCase, contract: orderContract },
  asks: [{ about: "the task", from: [helper], protocol: toLead }],
});
