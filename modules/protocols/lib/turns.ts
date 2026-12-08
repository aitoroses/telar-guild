import type { AnyProtocol, AnyStep, Need } from "telar/spec";
import type { GuildRole } from "../../primitives/index.ts";

/** Who moves a protocol state: the roles whose answers it waits on, or the host alone. */
export type Turn = readonly GuildRole[] | "system";

/** Declared turns, by protocol name and then state. A state left out has its turn inferred. */
export type DeclaredTurns = Readonly<Record<string, Readonly<Record<string, Turn>>>>;

const answerRoles = (needs: readonly Need[]): readonly string[] =>
  needs.flatMap((need) =>
    need.kind === "answer-need"
      ? need.roles.map((role) => role.name)
      : need.kind === "any-need"
        ? answerRoles(need.of)
        : [],
  );

const describe = (roles: readonly string[]) => (roles.length === 0 ? "none" : roles.join("|"));

/**
 * Every non-final state has one turn holder (ADR 0103). A required answer step, one telar opens a
 * debt for, comes only from that holder: a declared "system" state allows none, a declared role
 * list needs each step's roles to include one of them, and an undeclared state needs all its
 * required answer steps to share a role. Any other answer from that state must be optional.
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
        const required = proto.steps
          .filter((s: AnyStep) => s.from === state && s.optional !== true)
          .map((s) => ({ name: s.name, roles: [...new Set(answerRoles(s.needs))] }))
          .filter((s) => s.roles.length > 0);
        const turn = turns[state];
        const at = `${proto.name}.${state}`;
        if (turn === "system") {
          return required.map(
            (s) => `${at} ${s.name}: roles ${describe(s.roles)} answer a state the host moves`,
          );
        }
        if (turn !== undefined) {
          return required
            .filter((s) => !s.roles.some((role) => (turn as readonly string[]).includes(role)))
            .map(
              (s) =>
                `${at} ${s.name}: roles ${describe(s.roles)} are not its turn ${describe(turn)}`,
            );
        }
        const [first, ...rest] = required;
        if (first === undefined) return [];
        const shared = first.roles.filter((role) => rest.every((s) => s.roles.includes(role)));
        return shared.length > 0
          ? []
          : [
              `${at}: no one role answers ${required.map((s) => `${s.name} (${describe(s.roles)})`).join(", ")}`,
            ];
      });
  });
}
