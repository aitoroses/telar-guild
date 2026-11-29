import * as Schema from "effect/Schema";
import { contract, t, type StructContract, type TypeDef } from "telar/spec";

export interface StdTypedRef {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
}

const refFields = {
  kind: {
    audience: "agent",
    description: "Kind of referenced resource (for example, case, pr, project, repo)",
  },
  id: {
    audience: "agent",
    description: "Identifier of the referenced resource within its kind",
  },
  title: {
    audience: "person",
    description: "One-line human-readable title shown as the link label",
  },
} as const;

const refText = ({ audience, description }: (typeof refFields)[keyof typeof refFields]) =>
  Schema.NonEmptyString.pipe(Schema.annotate({ telarAudience: audience, description }));

export const StdTypedRefSchema: Schema.Codec<StdTypedRef> = Schema.Struct({
  kind: refText(refFields.kind),
  id: refText(refFields.id),
  title: refText(refFields.title),
});

export const TypedRefContract: StructContract<
  "typed-ref",
  {
    readonly kind: TypeDef<string>;
    readonly id: TypeDef<string>;
    readonly title: TypeDef<string>;
  }
> = contract("typed-ref", {
  kind: t.string({ nonEmpty: true, ...refFields.kind }),
  id: t.string({ nonEmpty: true, ...refFields.id }),
  title: t.string({ nonEmpty: true, ...refFields.title }),
});

const decodeRef = Schema.decodeUnknownSync(StdTypedRefSchema);

const makeRef = (kind: string, id: string, title: string): StdTypedRef =>
  decodeRef({ kind, id, title }, { onExcessProperty: "error" });

export const caseRef = (id: string, title: string): StdTypedRef => makeRef("case", id, title);
export const projectRef = (id: string, title: string): StdTypedRef => makeRef("project", id, title);
export const repoRef = (id: string, title: string): StdTypedRef => makeRef("repo", id, title);
