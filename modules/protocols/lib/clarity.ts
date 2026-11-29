import { BriefReturnedMessageKind, BriefSchema, type StdBrief } from "../../messages/index.ts";
import { fieldArg, messageKindName } from "./builder.ts";
import { ladder, rungLabel, type Policy } from "./policy.ts";
import { defineQuestion, oneLine, questionId, questionText, type Question } from "./question.ts";
import { guildRoleName } from "./roles.ts";

export const CLARITY_QUESTION: Question<"yes" | "missing", StdBrief> = defineQuestion({
  id: questionId("clarity"),
  text: questionText("Is this Brief clear, complete, and ready for the User?"),
  input: BriefSchema,
  options: [
    { id: "yes", description: oneLine("Brief is clear and ready for the User") },
    { id: "missing", description: oneLine("Brief is missing context, options, or evidence") },
  ],
  requiresEvidence: false,
  onSettle: {
    missing: [
      {
        kind: "emit-message",
        messageKind: messageKindName(BriefReturnedMessageKind.name),
        toRole: guildRoleName("chief-of-staff"),
        payloadMap: { missing: fieldArg("lastRationale") },
      },
    ],
  },
});

export const CLARITY_POLICY: Policy = ladder(
  [{ role: "reviewer", label: rungLabel("cheap"), threshold: 0.9 }],
  { role: "architect", label: rungLabel("strong") },
);
