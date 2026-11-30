import * as Schema from "effect/Schema";
import type { StdTypedRef } from "telar/std";

export type { StdTypedRef } from "telar/std";

const refText = (telarAudience: "agent" | "person", description: string) =>
  Schema.NonEmptyString.pipe(Schema.annotate({ telarAudience, description }));

export const StdTypedRefSchema: Schema.Codec<StdTypedRef> = Schema.Struct({
  kind: refText("agent", "Kind of referenced resource (for example, case, pr, project, repo)"),
  id: refText("agent", "Identifier of the referenced resource within its kind"),
  title: refText("person", "One-line human-readable title shown as the link label"),
});

const decodeRef = Schema.decodeUnknownSync(StdTypedRefSchema);

const makeRef = (kind: string, id: string, title: string): StdTypedRef =>
  decodeRef({ kind, id, title }, { onExcessProperty: "error" });

export const caseRef = (id: string, title: string): StdTypedRef => makeRef("case", id, title);
export const projectRef = (id: string, title: string): StdTypedRef => makeRef("project", id, title);
export const repoRef = (id: string, title: string): StdTypedRef => makeRef("repo", id, title);
