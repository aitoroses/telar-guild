import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Head } from "../../messages/index.ts";
import type { CaseHeadField } from "./field-table.ts";
import { GUILD_JUDGMENT_SPECS } from "./guild-legacy.ts";
import { JUDGMENT_INPUT_FIELD } from "./judgment.ts";
import { OUTCOME_HEAD_FIELD } from "./outcome-protocol.ts";
import { READING_HEAD_FIELD } from "./reading.ts";

export const GUILD_PROTOCOL_HEAD_FIELDS: Readonly<Record<string, CaseHeadField>> = Object.freeze({
  ...(OUTCOME_HEAD_FIELD !== undefined ? { outcome: OUTCOME_HEAD_FIELD } : {}),
  ...(READING_HEAD_FIELD !== undefined ? { reading: READING_HEAD_FIELD } : {}),
  ...Object.fromEntries(
    GUILD_JUDGMENT_SPECS.filter(([q]) => q.input === Head).map(([q]) => [
      q.id,
      { field: JUDGMENT_INPUT_FIELD, required: true },
    ]),
  ),
});

export class MissingCaseHeadError extends Error {
  override readonly name: string = "MissingCaseHeadError";
  readonly code = "MISSING_CASE_HEAD" as const;
  readonly caseId: string;
  readonly protocol: string;
  readonly field: string;
  constructor(caseId: string, protocol: string, field: string) {
    super(`case ${caseId} (${protocol}) is missing head field "${field}"`);
    this.caseId = caseId;
    this.protocol = protocol;
    this.field = field;
  }
}

const decodeHead = Schema.decodeUnknownResult(Head);

export function caseHead(c: {
  readonly id: string;
  readonly protocol: string;
  readonly data: Readonly<Record<string, unknown>>;
}): Head | undefined {
  const decl = GUILD_PROTOCOL_HEAD_FIELDS[c.protocol];
  if (decl === undefined) return undefined;
  const raw = c.data[decl.field];
  if (raw === undefined) {
    if (decl.required) throw new MissingCaseHeadError(c.id, c.protocol, decl.field);
    return undefined;
  }
  const parsed = decodeHead(raw);
  if (Result.isFailure(parsed)) throw new MissingCaseHeadError(c.id, c.protocol, decl.field);
  return parsed.success;
}
