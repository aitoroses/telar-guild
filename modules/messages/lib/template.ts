import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { CanonicalJsonError, canonicalJcs } from "../../primitives/index.ts";
import { NoAckSchema, type NoAck } from "./brief.ts";

const MESSAGE_NAME_RE = /^[a-z][a-z0-9-]*$/;
const LOGIC_PREFIXES = new Set(["#", "/", "^", "!", ">", "&"]);

export class TemplateError extends Error {
  override readonly name: string = "TemplateError";
}

type TemplatePart =
  | { readonly kind: "literal"; readonly text: string }
  | { readonly kind: "placeholder"; readonly field: string };

export interface ParsedMessageTemplate<Payload> {
  readonly raw: string;
  readonly placeholders: readonly (keyof Payload & string)[];
  render(payload: Payload): string;
}

export interface MessageKindDef<Payload> {
  readonly name: string;
  readonly payloadSchema: Schema.Decoder<Payload>;
  readonly template: ParsedMessageTemplate<Payload>;
  readonly ack: NoAck;
}

function extractStructFields(schema: Schema.Top): ReadonlySet<string> {
  const ast = schema.ast;
  if (ast["_tag"] !== "Objects" || ast.indexSignatures.length > 0) {
    throw new TemplateError("Message payload schema must be a struct without index signatures");
  }
  const fields = new Set<string>();
  for (const sig of ast.propertySignatures) {
    if (typeof sig.name !== "string") {
      throw new TemplateError("Message payload struct fields must have string keys");
    }
    fields.add(sig.name);
  }
  return fields;
}

function isDeclaredPayloadKey<Payload>(
  key: string,
  declared: ReadonlySet<string>,
  schema: Schema.Decoder<Payload>,
): key is keyof Payload & string {
  return schema.ast["_tag"] === "Objects" && declared.has(key);
}

function pushLiteral(text: string, parts: TemplatePart[]): void {
  if (text.includes("}}")) {
    throw new TemplateError("Unexpected `}}` in template");
  }
  if (text.length > 0) {
    parts.push({ kind: "literal", text });
  }
}

function renderFieldValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "boolean") return value ? "true" : "false";
  try {
    return canonicalJcs(value);
  } catch (err: unknown) {
    if (err instanceof CanonicalJsonError) {
      throw new TemplateError(err.message);
    }
    throw err;
  }
}

export function parseLogicLessTemplate<Payload>(
  template: string,
  payloadSchema: Schema.Decoder<Payload>,
): ParsedMessageTemplate<Payload> {
  if (template.length === 0) {
    throw new TemplateError("Template must not be empty");
  }
  const declaredFields = extractStructFields(payloadSchema);
  const parts: TemplatePart[] = [];
  const placeholders: (keyof Payload & string)[] = [];
  let rest = template;
  while (rest.length > 0) {
    const open = rest.indexOf("{{");
    if (open === -1) {
      pushLiteral(rest, parts);
      break;
    }
    pushLiteral(rest.slice(0, open), parts);
    const after = rest.slice(open + 2);
    const close = after.indexOf("}}");
    if (close === -1) {
      throw new TemplateError("Unclosed `{{` in template");
    }
    const key = after.slice(0, close);
    const first = key[0] ?? "";
    if (
      key.length === 0 ||
      key.includes("{") ||
      key.includes("}") ||
      LOGIC_PREFIXES.has(first) ||
      /\s/.test(key)
    ) {
      throw new TemplateError(`Invalid placeholder ${JSON.stringify(key)}`);
    }
    if (!isDeclaredPayloadKey(key, declaredFields, payloadSchema)) {
      throw new TemplateError(`Unknown payload field ${JSON.stringify(key)}`);
    }
    parts.push({ kind: "placeholder", field: key });
    if (!placeholders.includes(key)) {
      placeholders.push(key);
    }
    rest = after.slice(close + 2);
  }
  const decodePayload = Schema.decodeUnknownResult(payloadSchema);
  return Object.freeze({
    raw: template,
    placeholders: Object.freeze(placeholders),
    render(payload: Payload): string {
      const decoded = decodePayload(payload, { onExcessProperty: "error" });
      if (Result.isFailure(decoded)) {
        throw new TemplateError(`Invalid template payload: ${decoded.failure.message}`);
      }
      const record: unknown = decoded.success;
      if (!Predicate.isObject(record) || Array.isArray(record)) {
        throw new TemplateError("Template payload must decode to an object");
      }
      const map: Readonly<Record<string, unknown>> = record;
      let out = "";
      for (const part of parts) {
        if (part.kind === "literal") {
          out += part.text;
        } else {
          if (!Object.hasOwn(map, part.field) || map[part.field] === undefined) {
            throw new TemplateError(`Missing field ${JSON.stringify(part.field)}`);
          }
          out += renderFieldValue(map[part.field]);
        }
      }
      return out;
    },
  });
}

const decodeNoAck = Schema.decodeUnknownResult(NoAckSchema);

export function defineMessageKind<Payload>(input: {
  readonly name: string;
  readonly payloadSchema: Schema.Decoder<Payload>;
  readonly template: string;
  readonly ack: NoAck;
}): MessageKindDef<Payload> {
  if (!MESSAGE_NAME_RE.test(input.name)) {
    throw new TemplateError(`Invalid message kind name ${JSON.stringify(input.name)}`);
  }
  const ackRes = decodeNoAck(input.ack, { onExcessProperty: "error" });
  if (Result.isFailure(ackRes)) {
    throw new TemplateError(`Invalid message ack: ${ackRes.failure.message}`);
  }
  const parsed = parseLogicLessTemplate(input.template, input.payloadSchema);
  return Object.freeze({
    name: input.name,
    payloadSchema: input.payloadSchema,
    template: parsed,
    ack: ackRes.success,
  });
}
