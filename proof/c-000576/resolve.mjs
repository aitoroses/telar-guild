import { matchSeatRoutingRule, readAdoptedRoutingRules } from "./modules/world/index.ts";

const accounts = ["opus-acct", "sonnet-acct"].map((id) => ({ id, provider: "claude", cap: 1, enabled: true }));
const rule = (match, account, model, effort) => ({ match, prefer: { account, model, effort } });
const BIG = rule({ role: "builder" }, "opus-acct", "opus", "xhigh");
const SMALL = rule({ role: "builder", maxEstimatedLines: 150 }, "sonnet-acct", "sonnet", "high");
const PROJECT = rule({ role: "builder", project: "alpha" }, "opus-acct", "opus", "max");

function pick(routing, role, data, project) {
  const powers = {
    read: {
      rules: () => ({ accounts, routing, projects: { alpha: { area: "core" } } }),
      case: () => ({ protocol: "outcome", data: { project, ...data } }),
    },
  };
  const seat = { installation: "i", seat: "s-1", role, binding: { kind: "case", case_id: "c-1" } };
  const m = matchSeatRoutingRule(seat, readAdoptedRoutingRules(powers.read), powers);
  return m === undefined ? "none" : `${m.rule.prefer.account}/${m.rule.prefer.model}/${m.rule.prefer.effort}`;
}

const out = [];
const both = [BIG, SMALL];
for (const n of [0, 150, 151, 5000]) {
  out.push(`${n} ${pick(both, "builder", { estimatedLines: n }, "demo")} reversed:${pick([...both].reverse(), "builder", { estimatedLines: n }, "demo")}`);
}
out.push(`unset ${pick(both, "builder", {}, "demo")}`);
out.push(`string ${pick(both, "builder", { estimatedLines: "100" }, "demo")}`);
out.push(`reviewer-small ${pick(both, "reviewer", { estimatedLines: 10 }, "demo")}`);
out.push(`project-beats-size ${pick([BIG, SMALL, PROJECT], "builder", { estimatedLines: 10 }, "alpha")}`);
out.push(`no-bound-rules ${pick([BIG], "builder", { estimatedLines: 10 }, "demo")}`);
const TIER2 = rule({ role: "builder", maxEstimatedLines: 400 }, "opus-acct", "opus", "high");
out.push(`smallest-bound-wins ${pick([TIER2, SMALL, BIG], "builder", { estimatedLines: 100 }, "demo")} ${pick([SMALL, TIER2, BIG], "builder", { estimatedLines: 300 }, "demo")}`);
console.log(out.join("\n"));
