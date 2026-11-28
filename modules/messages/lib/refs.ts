import * as Schema from "effect/Schema";

export interface StdTypedRef {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
}

export const StdTypedRefSchema: Schema.Codec<StdTypedRef> = Schema.Struct({
  kind: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
});

const decodeRef = Schema.decodeUnknownSync(StdTypedRefSchema);

const makeRef = (kind: string, id: string, title: string): StdTypedRef =>
  decodeRef({ kind, id, title }, { onExcessProperty: "error" });

export const caseRef = (id: string, title: string): StdTypedRef => makeRef("case", id, title);
export const projectRef = (id: string, title: string): StdTypedRef => makeRef("project", id, title);
export const repoRef = (id: string, title: string): StdTypedRef => makeRef("repo", id, title);
