import type { RunnerReport, ShowSeat, WorldPowers } from "telar/spec";
import { isRec, optStr, type Rec } from "./bb-cli.ts";
import { CURSOR_CLEARED, nonEmptyStr } from "./bb-cursor.ts";
import { bbBin, type BbOptions } from "./bb-options.ts";

// No seat asks by a provider dialog (ADR 0096). The runner answers each pending question once,
// on its free-text `<id>_custom` fields, with a fixed text that points the seat at its Ask. It
// never resolves any other kind of dialog: that one is only shown as pendingInteraction.
export const REDIRECT_TEXT =
  "No dialogs here. Decide by the default answer rule and record it in decisions. If the rule does not settle it, answer Ask with telar answer (telar show gives the shape).";
export const CONVERSATION_REDIRECT_TEXT =
  "No dialogs here. Decide by the default answer rule and record it in decisions. If the rule does not settle it, ask the User with your conversation's Ask answer, such as AskNonReserved, with telar answer (telar show gives the shape).";

const CONVERSATION_ROLES: ReadonlySet<string> = new Set(["chief-of-staff", "area", "topic"]);
const QUESTION_KIND = "user_question";
const CUSTOM_SUFFIX = "_custom";

interface BbInteraction {
  readonly id: string;
  readonly status: string;
  readonly kind: string;
  readonly payload: Rec;
}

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
    return [{ id, status, kind, payload: item["payload"] }];
  });
}

/** The ids of a question dialog's base questions: every id but bb's `<id>_custom` companions. */
const baseQuestionIds = (interaction: BbInteraction): readonly string[] => {
  const questions: readonly unknown[] = Array.isArray(interaction.payload["questions"])
    ? interaction.payload["questions"]
    : [];
  return questions.flatMap((q) => {
    const id = isRec(q) ? optStr(q, "id") : undefined;
    return id === undefined || id.endsWith(CUSTOM_SUFFIX) ? [] : [id];
  });
};

/**
 * Answers the first pending question dialog not yet redirected with the fixed text, once. A call
 * bb refuses changes no holder field, so the next poll tries again.
 */
export function redirectQuestions(
  report: RunnerReport,
  seat: ShowSeat,
  options: BbOptions,
  powers: WorldPowers,
): RunnerReport {
  const holder = seat.holder ?? {};
  const shown = nonEmptyStr(holder["pendingInteraction"]);
  if (report.state === "ended") return report;
  if (report.state !== "working" && shown === undefined) return report;
  const listed = powers.process({
    executable: bbBin(options),
    args: ["thread", "interactions", "list", report.ref, "--json"],
  });
  const interactions = listed.exitCode === 0 ? parseInteractions(listed.stdout) : undefined;
  if (interactions === undefined) return report;
  const pending = interactions.filter((i) => i.status === "pending");
  const fields: Record<string, string> = {};

  const redirected = nonEmptyStr(holder["redirectedInteraction"]);
  const question = pending.find(
    (i) => i.kind === QUESTION_KIND && i.id !== redirected && baseQuestionIds(i).length > 0,
  );
  let answered: string | undefined;
  if (question !== undefined) {
    const text = CONVERSATION_ROLES.has(seat.role) ? CONVERSATION_REDIRECT_TEXT : REDIRECT_TEXT;
    const ids = baseQuestionIds(question);
    const args = ["thread", "interactions", "answer", question.id, report.ref, "--json"];
    for (const id of ids) args.push("--text", `${id}${CUSTOM_SUFFIX}=${text}`);
    if (powers.process({ executable: bbBin(options), args }).exitCode === 0) {
      answered = question.id;
      const before = Number.parseInt(holder["redirectedQuestions"] ?? "", 10);
      fields["redirectedInteraction"] = question.id;
      fields["redirectedQuestions"] = String((Number.isNaN(before) ? 0 : before) + ids.length);
    }
  }

  const unseen = pending.find((i) => i.id !== answered);
  if (unseen !== undefined) fields["pendingInteraction"] = unseen.kind;
  else if (shown !== undefined) fields["pendingInteraction"] = CURSOR_CLEARED;

  if (Object.keys(fields).length === 0) return report;
  return { ...report, holder: { ...report.holder, ...fields } };
}
