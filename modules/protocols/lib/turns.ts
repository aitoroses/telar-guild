import type { AnyProtocol, AnyStep, Need, NeedDecl, TelarSpecV1 } from "telar/spec";
import type { GuildRole } from "../../primitives/index.ts";

/**
 * Who moves a protocol state: the roles whose answers it waits on, or "system" when no role's answer
 * is owed there, because the host moves it on an observation, a child's end or a guard, or because
 * it is standing.
 */
export type Turn = readonly GuildRole[] | "system";

/** Declared turns, by protocol name and then state. Every open state of a checked protocol has one. */
export type DeclaredTurns = Readonly<Record<string, Readonly<Record<string, Turn>>>>;

const answerRoles = (needs: readonly Need[]): readonly string[] =>
  needs.flatMap((need) =>
    need.kind === "answer-need"
      ? need.roles.map((role) => role.name)
      : need.kind === "any-need"
        ? answerRoles(need.of)
        : [],
  );

const specAnswerRoles = (needs: readonly NeedDecl[]): readonly string[] =>
  needs.flatMap((need) =>
    need.kind === "answer" ? need.roles : need.kind === "any" ? specAnswerRoles(need.of) : [],
  );

const describe = (roles: readonly string[]) => roles.join("|");

/**
 * Every open state declares its turn (ADR 0103), never inferred from the steps it checks, so a step
 * that loses its optional flag cannot appoint its own role. A required answer step, one telar opens
 * a debt for, comes only from the turn holder: a "system" state allows none, and a role list needs
 * each step's roles to include one of them. Any other answer from that state must be optional.
 * Returns one line per violation, empty when every state keeps its turn.
 */
export function checkTurns(
  protocols: readonly AnyProtocol[],
  declared: DeclaredTurns,
): readonly string[] {
  return protocols.flatMap((proto) => {
    const final = new Set<string>(proto.final);
    const turns = declared[proto.name] ?? {};
    return proto.states
      .filter((state) => !final.has(state))
      .flatMap((state) => {
        const at = `${proto.name}.${state}`;
        const turn = turns[state];
        if (turn === undefined) return [`${at}: no declared turn`];
        const holders: readonly string[] = turn === "system" ? [] : turn;
        return proto.steps
          .filter((s: AnyStep) => s.from === state && s.optional !== true)
          .map((s) => ({ name: s.name, roles: [...new Set(answerRoles(s.needs))] }))
          .filter((s) => s.roles.length > 0 && !s.roles.some((role) => holders.includes(role)))
          .map((s) =>
            turn === "system"
              ? `${at} ${s.name}: roles ${describe(s.roles)} answer a state no role owes`
              : `${at} ${s.name}: roles ${describe(s.roles)} are not its turn ${describe(turn)}`,
          );
      });
  });
}

/**
 * The User seat never owes a debt: no non-optional answer step names "user", no bound escalates
 * onLimit to "user", no protocol emits an ack-bearing message to "user", no message miss handler
 * opens a case for "user", and no declared turn names "user" (ADR 0117).
 */
export function checkNoUserDebts(spec: TelarSpecV1, turns: DeclaredTurns): readonly string[] {
  const violations: string[] = [];
  for (const [protoName, proto] of Object.entries(spec.protocols)) {
    for (const [boundName, boundDecl] of Object.entries(proto.bounds ?? {})) {
      if (boundDecl.onLimit === "user") {
        violations.push(`${protoName}.bounds.${boundName}: bound onLimit is user`);
      }
    }
    for (const s of proto.steps) {
      if (s.optional !== true && specAnswerRoles(s.needs).includes("user")) {
        violations.push(`${protoName}.${s.name}: non-optional answer step names user`);
      }
      if (s.bound !== undefined && "onLimit" in s.bound && s.bound.onLimit === "user") {
        violations.push(`${protoName}.${s.name}: inline bound onLimit is user`);
      }
      for (const effect of s.then) {
        if (effect.kind === "emit-message" && effect.toRole === "user") {
          const msg = spec.messages[effect.messageKind];
          if (msg !== undefined && msg.ack.kind !== "none") {
            violations.push(
              `${protoName}.${s.name}: emits ack-bearing message ${effect.messageKind} to user`,
            );
          }
        }
      }
    }
    for (const effect of proto.withdraw?.then ?? []) {
      if (effect.kind === "emit-message" && effect.toRole === "user") {
        const msg = spec.messages[effect.messageKind];
        if (msg !== undefined && msg.ack.kind !== "none") {
          violations.push(
            `${protoName}.withdraw: emits ack-bearing message ${effect.messageKind} to user`,
          );
        }
      }
    }
  }
  for (const [msgName, msg] of Object.entries(spec.messages)) {
    if (msg.ack.kind !== "none") {
      for (const action of msg.ack.onMiss) {
        if (action.kind === "open" && action.forRole === "user") {
          violations.push(`messages.${msgName}: ack onMiss opens ${action.protocol} for user`);
        }
      }
    }
  }
  for (const [protoName, states] of Object.entries(turns)) {
    for (const [state, turn] of Object.entries(states)) {
      if (turn !== "system" && turn.includes("user")) {
        violations.push(`${protoName}.${state}: declared turn includes user`);
      }
    }
  }
  return violations;
}
