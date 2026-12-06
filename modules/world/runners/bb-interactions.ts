import type { RunnerAnswer, RunnerReport, ShowSeat, WorldPowers } from "telar/spec";
import type { Ask, ConsultQuestion, Withdraw } from "../../messages/index.ts";
import { consultAnswer, consultState, type ConsultAnswerRow } from "./bb-consult-answer.ts";
import { isRec, optStr, type Rec } from "./bb-cli.ts";
import { CURSOR_CLEARED, nonEmptyStr } from "./bb-cursor.ts";
import { bbBin, type BbOptions } from "./bb-options.ts";

// A case-bound seat's provider dialog enters the guild flow (ADR 0090). Only a question on a
// builder, verifier or reviewer thread is relayed, as Ask on the seat's own case. Every other
// pending dialog is shown as pendingInteraction and never resolved by the runner.
const RELAYING_ROLES: ReadonlySet<string> = new Set(["builder", "verifier", "reviewer"]);
const QUESTION_KIND = "user_question";

interface BbInteraction {
  readonly id: string;
  readonly status: string;
  readonly kind: string;
  readonly payload: Rec;
  readonly resolution: unknown;
}

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

const interactionsListArgs = (ref: string): readonly string[] => [
  "thread",
  "interactions",
  "list",
  ref,
  "--json",
];

function parseInteractions(stdout: string): readonly BbInteraction[] | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed)) return undefined;
  return parsed.flatMap((item: unknown) => {
    if (!isRec(item) || !isRec(item["payload"])) return [];
    const id = optStr(item, "id");
    const status = optStr(item, "status");
    const kind = optStr(item["payload"], "kind");
    if (id === undefined || status === undefined || kind === undefined) return [];
    return [{ id, status, kind, payload: item["payload"], resolution: item["resolution"] }];
  });
}

const recs = (value: unknown): readonly Rec[] =>
  Array.isArray(value) ? value.filter((v): v is Rec => isRec(v)) : [];

/**
 * A question's options as the consult shows them, each with its bb value. A label is clipped to
 * the consult's 200 characters and numbered until it differs from every earlier label, numbered
 * ones included, so each label maps back to exactly one bb value.
 */
function consultOptions(
  question: Rec,
): readonly { readonly label: string; readonly value: string; readonly detail: string }[] {
  const seen = new Set<string>();
  return recs(question["options"]).flatMap((o, index) => {
    const label = optStr(o, "label");
    const value = optStr(o, "value");
    if (label === undefined || value === undefined) return [];
    let unique = clip(label, 200);
    for (let n = index + 1; seen.has(unique); n++) unique = `${clip(label, 190)} (${String(n)})`;
    seen.add(unique);
    return [{ label: unique, value, detail: clip(optStr(o, "description") ?? label, 1000) }];
  });
}

function askOf(interaction: BbInteraction): Ask | undefined {
  const questions = recs(interaction.payload["questions"]).flatMap((q): ConsultQuestion[] => {
    const id = optStr(q, "id");
    const prompt = optStr(q, "prompt");
    if (id === undefined || prompt === undefined) return [];
    const options = consultOptions(q).map(({ label, detail }) => ({ label, detail }));
    return [{ id, prompt: clip(prompt, 2000), options, multiSelect: q["multiSelect"] === true }];
  });
  const [first, ...rest] = questions;
  return first === undefined
    ? undefined
    : { _tag: "Ask", interaction: interaction.id, questions: [first, ...rest] };
}

/**
 * The bb answer command for an answered consult, or undefined when a chosen label maps to no
 * option of the dialog or to more than one: the runner never sends a partial or guessed answer.
 */
export function interactionsAnswerArgs(
  interaction: BbInteraction,
  ref: string,
  row: ConsultAnswerRow,
): readonly string[] | undefined {
  const flags: string[] = [];
  for (const a of row.answers) {
    const question = recs(interaction.payload["questions"]).find((q) => q["id"] === a.questionId);
    const options = question === undefined ? [] : consultOptions(question);
    for (const label of a.choice ?? []) {
      const [option, ...others] = options.filter((o) => o.label === label);
      if (option === undefined || others.length > 0) return undefined;
      flags.push("--choice", `${a.questionId}=${option.value}`);
    }
    if (a.text !== undefined) flags.push("--text", `${a.questionId}=${a.text}`);
  }
  return ["thread", "interactions", "answer", interaction.id, ref, "--json", ...flags];
}

function resolutionOf(interaction: BbInteraction | undefined): string {
  if (interaction === undefined) return "The dialog is gone from the thread";
  const answers = isRec(interaction.resolution) ? interaction.resolution["answers"] : undefined;
  const chosen = isRec(answers)
    ? Object.entries(answers).flatMap(([questionId, answer]) => {
        if (!isRec(answer)) return [];
        const picked = (Array.isArray(answer["selected"]) ? answer["selected"] : []).map(
          (value: unknown) => {
            const question = recs(interaction.payload["questions"]).find(
              (q) => q["id"] === questionId,
            );
            const option = recs(question?.["options"]).find((o) => o["value"] === value);
            return option === undefined ? String(value) : (optStr(option, "label") ?? "");
          },
        );
        const text = optStr(answer, "text");
        return [`${questionId}: ${[...picked, ...(text !== undefined ? [text] : [])].join(", ")}`];
      })
    : [];
  const detail = chosen.length > 0 ? `: ${chosen.join("; ")}` : "";
  return clip(`Resolved in the thread (${interaction.status})${detail}`, 2000);
}

/**
 * Relays a case-bound seat's question as Ask, answers it back once its consult is answered, and
 * withdraws it when the thread resolved it first. One question is in flight per seat.
 */
export function relayInteractions(
  report: RunnerReport,
  seat: ShowSeat,
  options: BbOptions,
  powers: WorldPowers,
): RunnerReport {
  const holder = seat.holder ?? {};
  const relayed = nonEmptyStr(holder["relayedInteraction"]);
  const shown = nonEmptyStr(holder["pendingInteraction"]);
  if (report.state === "ended") return report;
  if (report.state !== "working" && relayed === undefined && shown === undefined) return report;
  const listed = powers.process({
    executable: bbBin(options),
    args: interactionsListArgs(report.ref),
  });
  const interactions = listed.exitCode === 0 ? parseInteractions(listed.stdout) : undefined;
  if (interactions === undefined) return report;
  const pending = interactions.filter((i) => i.status === "pending");
  const askCase =
    RELAYING_ROLES.has(seat.role) && seat.binding.kind === "case" ? seat.binding.case : undefined;
  const fields: Record<string, string> = {};
  const answers: RunnerAnswer[] = [];
  let inFlight = relayed;

  if (relayed !== undefined) {
    const dialog = pending.find((i) => i.id === relayed);
    const [answered] = powers.read.query(consultAnswer, { interaction: relayed });
    const [newest] = powers.read.query(consultState, { interaction: relayed });
    const args =
      answered !== undefined && dialog !== undefined
        ? interactionsAnswerArgs(dialog, report.ref, answered)
        : undefined;
    if (
      nonEmptyStr(holder["relayRefused"]) !== undefined ||
      (answered !== undefined && dialog !== undefined && args === undefined)
    ) {
      // A refused relay, or an answer that does not map onto the dialog, leaves the dialog to a
      // person: it is skipped and shown as pending.
      fields["skippedInteraction"] = relayed;
      inFlight = undefined;
    } else if (answered !== undefined) {
      // The relay stays until bb takes the answer, so a failed call is retried next pass.
      const sent =
        args === undefined || powers.process({ executable: bbBin(options), args }).exitCode === 0;
      if (sent) inFlight = undefined;
    } else if (newest?.state === "withdrawn") {
      // A Withdraw on the trail withdrew the consult while the dialog is still pending. Its case
      // has already returned, so the dialog is asked again on the next pass, never stranded.
      inFlight = undefined;
    } else if (dialog === undefined) {
      if (askCase !== undefined) {
        const withdraw: Withdraw = {
          _tag: "Withdraw",
          interaction: relayed,
          resolution: resolutionOf(interactions.find((i) => i.id === relayed)),
        };
        answers.push({ case: askCase, payload: withdraw });
      }
      inFlight = undefined;
    }
    if (inFlight === undefined) fields["relayedInteraction"] = CURSOR_CLEARED;
  }

  if (relayed === undefined && askCase !== undefined && report.state === "working") {
    const skipped = nonEmptyStr(holder["skippedInteraction"]);
    const ask = pending
      .filter((i) => i.kind === QUESTION_KIND && i.id !== skipped)
      .map(askOf)
      .find((a) => a !== undefined);
    if (ask !== undefined) {
      answers.push({ case: askCase, payload: ask });
      fields["relayedInteraction"] = ask.interaction;
      inFlight = ask.interaction;
    }
  }

  const unseen = pending.find((i) => i.id !== inFlight);
  if (unseen !== undefined) fields["pendingInteraction"] = unseen.kind;
  else if (shown !== undefined) fields["pendingInteraction"] = CURSOR_CLEARED;

  if (Object.keys(fields).length === 0 && answers.length === 0) return report;
  return {
    ...report,
    holder: { ...report.holder, ...fields },
    ...(answers.length > 0 ? { answers } : {}),
  };
}
