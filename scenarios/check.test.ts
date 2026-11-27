// `op check` on operator, and on the graph mistakes that types cannot see.
import { describe, expect, it } from "vitest";
import { check } from "telar-proto/op/check.ts";
import { actionSpec, bind, defineClass, installation, protocol, verdict, type Protocol } from "telar-proto/op/spec.ts";
import operator from "../spec/operator.ts";
import { specChange, write } from "../spec/classes.ts";
import { architect, lead, reviewer, user } from "../spec/roles.ts";

const only = (...protocols: Protocol[]) =>
  installation({
    name: "t",
    governedBy: specChange,
    roles: [user, lead, architect, reviewer],
    root: protocols[0]!,
    protocols,
  });
const rules = (...protocols: Protocol[]) => check(only(...protocols)).map((p) => p.rule);

describe("op check", () => {
  it("passes operator", () => {
    expect(check(operator)).toEqual([]);
  });

  it("finds a state no case can leave, and one no case can reach", () => {
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "stuck", "lost", "end"],
      start: "a",
      final: ["end"],
      steps: [
        { from: "a", to: "end", needs: [verdict(user, "yes")] },
        { from: "a", to: "stuck", needs: [verdict(user, "no")] },
      ],
    });
    expect(check(only(p))).toEqual([
      { where: "p: stuck", rule: "dead-end", hint: "add a step from stuck toward end" },
      { where: "p: lost", rule: "unreachable", hint: "add a step into lost, or remove the state" },
    ]);
  });

  it("finds a loop with no bound, and accepts it once one step is bounded", () => {
    const steps = [
      { from: "a", to: "b", needs: [verdict(reviewer, "findings")] },
      { from: "b", to: "a" },
      { from: "a", to: "end", needs: [verdict(reviewer, "ready")] },
    ] as const;
    const loose = protocol({
      name: "p",
      version: 1,
      states: ["a", "b", "end"],
      start: "a",
      final: ["end"],
      steps,
    });
    expect(rules(loose)).toEqual(["unbounded"]);
    const bounded = protocol({
      name: "p",
      version: 1,
      states: ["a", "b", "end"],
      start: "a",
      final: ["end"],
      steps: [
        { ...steps[0], bound: { rounds: 2, onLimit: lead } },
        steps[1],
        steps[2],
        { from: "a", to: "end", needs: [verdict(lead, "merge-with-exceptions")], optional: true },
      ],
    });
    expect(rules(bounded)).toEqual([]);
  });

  it("finds a verdict the round limit asks for that no step takes", () => {
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "end"],
      start: "a",
      final: ["end"],
      steps: [
        {
          from: "a",
          to: "a",
          needs: [verdict(reviewer, "findings")],
          bound: { rounds: 2, onLimit: lead },
        },
        { from: "a", to: "end", needs: [verdict(reviewer, "ready")] },
      ],
    });
    expect(check(only(p))).toEqual([
      {
        where: "p: a → a",
        rule: "limit",
        hint: "at the limit lead may answer merge-with-exceptions: add a step from a that takes it",
      },
    ]);
  });

  it("finds two steps that can fire at once", () => {
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "x", "y"],
      start: "a",
      final: ["x", "y"],
      steps: [
        { from: "a", to: "x", needs: [verdict(architect, "keep", "change")] },
        { from: "a", to: "y", needs: [verdict(architect, "change")] },
      ],
    });
    expect(rules(p)).toEqual(["ambiguous"]);
  });

  it("counts a class's requirement as a need: the user's yes tells two steps apart", () => {
    const people = defineClass("people", { requires: [verdict(user, "yes")] });
    const notify = bind(actionSpec<{ to: string }>("chat.send", { revert: "nothing-left" }), people);
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "sent", "dropped"],
      start: "a",
      final: ["sent", "dropped"],
      steps: [
        { from: "a", to: "sent", then: [notify({ to: "x" })] },
        { from: "a", to: "dropped", needs: [verdict(user, "no")] },
      ],
    });
    expect(rules(p)).toEqual([]);
  });

  it("refuses an action that cannot be undone under a class that does not admit it", () => {
    const drop = bind(actionSpec<{ table: string }>("db.drop", { revert: "impossible" }), write);
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "end"],
      start: "a",
      final: ["end"],
      steps: [{ from: "a", to: "end", then: [drop({ table: "t" })] }],
    });
    expect(check(only(p))[0]).toMatchObject({
      rule: "impossible",
      hint: "db.drop cannot be undone: bind it to a class that admits that, not write",
    });
  });

  it("finds names that do not exist: a protocol, an undeclared child, a role outside the installation", () => {
    const stranger = protocol({
      name: "stranger",
      version: 1,
      states: ["a", "end"],
      start: "a",
      final: ["end"],
      steps: [{ from: "a", to: "end" }],
    });
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "end"],
      start: "a",
      final: ["end"],
      children: [{ protocol: "ghost" }],
      steps: [
        {
          from: "a",
          to: "end",
          then: [{ kind: "open", protocol: "stranger", for: lead, blind: false }],
        },
      ],
    });
    const lonely = installation({
      name: "t",
      governedBy: specChange,
      roles: [user],
      root: p,
      protocols: [p, stranger],
    });
    expect(check(lonely).map((x) => x.rule)).toEqual(["role", "child", "protocol"]);
  });

  it("finds a protocol nested inside itself", () => {
    const p = protocol({
      name: "p",
      version: 1,
      states: ["a", "end"],
      start: "a",
      final: ["end"],
      children: [{ protocol: "p" }],
      steps: [{ from: "a", to: "end" }],
    });
    expect(rules(p)).toEqual(["nesting"]);
  });

  it("a retired version is an earlier one of a protocol the installation still has", () => {
    const p = protocol({
      name: "p",
      version: 2,
      states: ["a", "end"],
      start: "a",
      final: ["end"],
      steps: [],
    });
    const at = (version: number, name = "p") => ({ ...p, name, version });
    const retired = (...r: Protocol[]) => check({ ...only(p), retired: r }).filter((x) => x.rule === "retired");
    expect(retired(at(1))).toEqual([]);
    expect(retired(at(2)).map((x) => x.hint)).toEqual(["retire only versions before v2"]);
    expect(retired(at(1, "q")).map((x) => x.hint)).toEqual(["add the current q to protocols, or drop the retired one"]);
    expect(retired(at(1), at(1)).map((x) => x.hint)).toEqual(["keep each retired version once"]);
  });
});
