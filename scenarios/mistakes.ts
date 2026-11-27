// Seven mistakes an agent could make while writing a spec. The type checker must reject each one:
// if a line below starts to compile, its @ts-expect-error fails `just typecheck`.
import { bind, field, installation, protocol, verdict } from "telar-proto/op/spec.ts";
import type { Sha } from "telar-proto/std/git.ts";
import * as github from "telar-proto/std/github.ts";
import { write } from "../spec/classes.ts";
import { builder, lead, reviewer, user } from "../spec/roles.ts";

const pr = field<github.PrNumber>("pr");
const head = field<Sha>("head");
const merge = bind(github.merge, write);

export const broken = protocol({
  name: "broken",
  version: 1,
  states: ["a", "b"],
  start: "a",
  final: ["b"],
  steps: [
    // @ts-expect-error 1: a state that does not exist
    { from: "a", to: "bb" },
    // @ts-expect-error 2: a verdict the role does not have
    { from: "a", to: "b", needs: [verdict(reviewer, "ok")] },
    // @ts-expect-error 3: a role that gives no verdicts
    { from: "a", to: "b", needs: [verdict(builder, "done")] },
    // @ts-expect-error 4: an action where a condition goes
    { from: "a", to: "b", needs: [merge({ pr, head })] },
    // @ts-expect-error 5: a plugin's action that the installation never bound to a class
    { from: "a", to: "b", then: [github.merge({ pr, head })] },
    // @ts-expect-error 6: a bare number is not a PrNumber
    { from: "a", to: "b", needs: [github.prGreen({ pr: 12, head })] },
  ],
});

// @ts-expect-error 7: no class governs changes to this spec
export default installation({ name: "x", roles: [user, lead], root: broken, protocols: [broken] });
