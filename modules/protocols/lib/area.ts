import {
  answer,
  bound,
  childrenEnded,
  contract,
  caseRef,
  emit,
  fields,
  fromAnswer,
  guide,
  openChild,
  protocol,
  protocolRef,
  step,
  t,
  type AnyProtocol,
} from "telar/spec";
import { AreaOpenedMessageKind } from "../../messages/index.ts";
import { CONVERSATION_PROTOCOL_NAME } from "./conversation.ts";
import { AREA_PROTOCOL_NAME, area, chiefOfStaff, topic, gardener, retroRole } from "./roles.ts";

import { scheduleFields } from "./schedule.ts";
import { investigationSource } from "./investigation-source.ts";
import type { InvestigationPolicy } from "./improvement.ts";
import type { Turn } from "./turns.ts";

const agentText = (description: string) =>
  t.string({ nonEmpty: true, audience: "agent", description });

const investigationPrompt = (description: string) =>
  t.string({ nonEmpty: true, maxLength: 1200, audience: "agent", description });

const MAX_TOPICS_PER_AREA = 500;

const modes = ["garden", "weeds", "shape", "formal", "verify", "no-prose"] as const;
const choice = (values: readonly string[]) => {
  const [first, ...rest] = [...new Set(values)];
  if (!first) throw new Error("Cannot offer an empty choice");
  return t.enum([first, ...rest], { description: "Configured scope", audience: "agent" });
};
function investigationVariants(policies: readonly InvestigationPolicy[]) {
  const retro = policies.filter((p) => p.retro);
  const participants = retro.filter(
    (p) => p.retro?.participation && p.retro.participation !== "off",
  );
  const garden = policies.filter((p) => p.garden);
  const project = retro.length ? choice(retro.map((p) => p.project)) : undefined;
  const prompt = investigationPrompt("Open question. Use OpenTurnRetro for a specific work fact.");
  const target = garden.length
    ? {
        project: choice(garden.map((p) => p.project)),
        repo: choice(garden.flatMap((p) => p.repos)),
      }
    : undefined;
  return {
    ...(participants.length
      ? {
          OpenParticipationRetro: {
            project: choice(participants.map((p) => p.project)),
            targetOutcome: caseRef,
            targetWork: agentText("Work fact from retro-participations for this outcome"),
          },
        }
      : {}),
    ...(project
      ? {
          OpenRetro: { project },
          OpenOutcomeRetro: { project, targetOutcome: caseRef },
          OpenFocusedRetro: { project, targetOutcome: caseRef, prompt },
          OpenTurnRetro: {
            project,
            targetOutcome: caseRef,
            prompt,
            targetWork: agentText("Work fact from the request or retro-window for this outcome"),
          },
        }
      : {}),
    ...(target
      ? {
          OpenGarden: { ...target, mode: t.enum(modes) },
          OpenChallenge: {
            ...target,
            prompt: investigationPrompt(
              "Experiment on the latest closed outcome diff only. Use OpenSourceChallenge for specific files.",
            ),
          },
          OpenSourceChallenge: {
            ...target,
            prompt: investigationPrompt(
              "Objective, measurements and verified constraints. A catalog worker can locate the caller and operation when files=[]. Before proposing reuse, check where the input comes from and cite what the caller can access. Summarize and cite Markdown rules here. One unsupported file blocks the entire request.",
            ),
            source: investigationSource,
          },
        }
      : {}),
  };
}

const areaAnswer = (policies: readonly InvestigationPolicy[]) =>
  contract(
    "area-answer",
    t.union({
      ...investigationVariants(policies),
      OpenTopic: {
        kind: t.enum(["subject", "person", "ritual"], {
          audience: "agent",
          description:
            "Topic kind: subject (workstream/subject), person (1:1 person thread), or ritual (recurring review/status)",
        }),
        title: agentText("Short title of the topic"),
        doneWhen: agentText("Observable condition that closes the topic"),
        first: agentText("The User's first message on this topic, as they said it"),
        heard: t.optional(agentText("Trail fact id of the User's message this answer relays")),
      },
      CloseArea: { reason: agentText("Why the area ends") },
    }),
  );

/** No area state is owed: open is standing, and the host moves opening and closing (ADR 0103). */
export const AREA_TURNS: Readonly<Record<string, Turn>> = {
  opening: "system",
  open: "system",
  closing: "system",
};

function areaModel(policies: readonly InvestigationPolicy[]) {
  const areaData = fields({ area: t.string({ nonEmpty: true }), ...scheduleFields(policies) });
  const openAnswer = areaAnswer(policies);
  const participation = policies.some(
    (p) => p.retro?.participation && p.retro.participation !== "off",
  );
  const investigationSteps = (kind: "retro" | "garden") => {
    if (!policies.some((p) => p[kind])) return [];
    const tags =
      kind === "retro"
        ? ([
            "OpenRetro",
            "OpenOutcomeRetro",
            "OpenFocusedRetro",
            "OpenTurnRetro",
            ...(participation ? ["OpenParticipationRetro" as const] : []),
          ] as const)
        : (["OpenGarden", "OpenChallenge", "OpenSourceChallenge"] as const);
    return tags.map((tag) => {
      const focused = tag === "OpenFocusedRetro" || tag === "OpenTurnRetro";
      const directed = tag === "OpenChallenge" || tag === "OpenSourceChallenge" || focused;
      const turn = tag === "OpenTurnRetro" || tag === "OpenParticipationRetro";
      return step(
        "open-" +
          tag
            .slice(4)
            .replace(/(.+)Retro$/, "$1-retro")
            .toLowerCase(),
        {
          from: "open",
          to: "open",
          optional: true,
          ...(tag === "OpenSourceChallenge"
            ? {
                guide: guide`Use a reachable measured commit. Check file policy. Open scope with catalog? Send files=[]. Summarize Markdown rules and cite them in the prompt. For restricted scope or no catalog, pick code or a contract test. Include other files only if supported. Give costs or delays from comparable cases when available.`,
              }
            : tag === "OpenChallenge"
              ? {
                  guide: guide`Check garden-context first. Only the latest closed outcome supplies a diff. Use OpenSourceChallenge for other code. Naming files in a prompt cannot select them.`,
                }
              : {}),
          needs: [answer(chiefOfStaff, openAnswer, [tag])],
          then: [
            openChild(protocolRef(kind), {
              for: kind === "retro" ? retroRole : gardener,
              data: {
                project: fromAnswer("project"),
                area: areaData.area,
                ...(kind === "garden" ? { repo: fromAnswer("repo") } : {}),
                targetOutcome:
                  tag === "OpenOutcomeRetro" || focused || turn ? fromAnswer("targetOutcome") : "",
                ...(turn ? { targetWork: fromAnswer("targetWork") } : {}),
                mode:
                  tag === "OpenParticipationRetro"
                    ? "participation"
                    : tag === "OpenChallenge" || tag === "OpenSourceChallenge"
                      ? "challenge"
                      : kind === "retro"
                        ? "retro"
                        : fromAnswer("mode"),
                prompt: directed ? fromAnswer("prompt") : "",
                directed,
                ...(tag === "OpenSourceChallenge" ? { source: fromAnswer("source") } : {}),
              },
            }),
          ],
          bound: bound("investigations", { max: 500, onLimit: chiefOfStaff }),
        },
      );
    });
  };
  return { areaData, openAnswer, investigationSteps };
}
export function buildAreaProtocol({
  multiArea,
  policies = [],
}: {
  readonly multiArea: boolean;
  readonly policies?: readonly InvestigationPolicy[];
}): AnyProtocol {
  const { areaData, openAnswer, investigationSteps } = areaModel(policies);
  const openers = multiArea ? ([area, chiefOfStaff] as const) : ([chiefOfStaff] as const);
  // The area's steps are optional, so nothing is owed on a fresh area. This message is what
  // spawns the seats that open its topics on the first pass.
  const told = multiArea ? ([area, chiefOfStaff] as const) : ([chiefOfStaff] as const);
  return protocol(AREA_PROTOCOL_NAME, {
    states: ["opening", "open", "closing", "closed"],
    start: "opening",
    final: ["closed"],
    standing: ["open"],
    data: areaData,
    display: {
      title: guide`Area ${areaData.area}`,
      fields: [areaData.area],
    },
    guide: guide`Owns one area's topics and conversations.`,
    children: [
      protocolRef(CONVERSATION_PROTOCOL_NAME),
      ...(policies.length ? [protocolRef("improvement")] : []),
      ...(["retro", "garden"] as const)
        .filter((k) => policies.some((p) => p[k]))
        .map((k) => protocolRef(k)),
    ],
    steps: [
      step("start", {
        from: "opening",
        to: "open",
        then: told.map((to) =>
          emit(AreaOpenedMessageKind, { to, payload: { area: areaData.area } }),
        ),
      }),
      ...investigationSteps("retro"),
      ...investigationSteps("garden"),
      step("open-topic", {
        from: "open",
        to: "open",
        optional: true,
        needs: [answer(openers, openAnswer, ["OpenTopic"])],
        then: [
          openChild(protocolRef(CONVERSATION_PROTOCOL_NAME), {
            for: topic,
            data: {
              kind: fromAnswer("kind"),
              area: areaData.area,
              title: fromAnswer("title"),
              doneWhen: fromAnswer("doneWhen"),
              first: fromAnswer("first"),
              notes: [],
            },
          }),
        ],
        bound: bound("topics", { max: MAX_TOPICS_PER_AREA, onLimit: chiefOfStaff }),
        guide: guide`Open a topic when the User asks for one or a need has no home. Set kind to "subject" (workstream/subject), "person" (1:1 person thread), or "ritual" (recurring review/status), write the User's words as first, and name their message in heard when you relay it.`,
      }),
      step("begin-close", {
        from: "open",
        to: "closing",
        optional: true,
        needs: [answer(chiefOfStaff, openAnswer, ["CloseArea"])],
      }),
      step("finish", {
        from: "closing",
        to: "closed",
        needs: [childrenEnded({ allowEmpty: true })],
      }),
    ],
  });
}

export const areaProtocol: AnyProtocol = buildAreaProtocol({ multiArea: true });
