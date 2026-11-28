import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { NoAckSchema, type NoAck } from "./brief.ts";

const MESSAGE_NAME_RE = /^[a-z][a-z0-9-]*$/;
const LOGIC_PREFIXES = new Set(["#", "/", "^", "!", ">", "&"]);
const ESC_CHARS = '"\\\b\f\n\r\t';
const ESC_REPL = ['\\"', "\\\\", "\\b", "\\f", "\\n", "\\r", "\\t"];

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
  readonly payloadSchema: Schema.Codec<Payload>;
  readonly template: ParsedMessageTemplate<Payload>;
  readonly ack: NoAck;
}

function jcsString(v: string): string {
  let out = '"';
  for (let i = 0; i < v.length; i += 1) {
    const c = v.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const next = i + 1 < v.length ? v.charCodeAt(i + 1) : -1;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += v.slice(i, i + 2);
        i += 1;
        continue;
      }
      throw new TemplateError(`Lone high surrogate at ${i}`);
    }
    if (c >= 0xdc00 && c <= 0xdfff) throw new TemplateError(`Lone low surrogate at ${i}`);
    const ch = v[i] ?? "";
    const ei = ESC_CHARS.indexOf(ch);
    out +=
      ei >= 0 ? (ESC_REPL[ei] ?? ch) : c < 0x20 ? `\\u00${c.toString(16).padStart(2, "0")}` : ch;
  }
  return `${out}"`;
}

function jcsValue(v: unknown, seen: Set<object>): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new TemplateError(`Non-finite number in payload: ${String(v)}`);
    return Object.is(v, -0) || v === 0 ? "0" : String(v);
  }
  if (typeof v === "string") return jcsString(v);
  if (typeof v !== "object") throw new TemplateError(`Unsupported payload value: ${typeof v}`);
  if (seen.has(v)) throw new TemplateError("Circular payload value");
  seen.add(v);
  try {
    if (Array.isArray(v)) {
      const items: string[] = [];
      for (let i = 0; i < v.length; i += 1) {
        if (!Object.hasOwn(v, i) || v[i] === undefined) {
          throw new TemplateError(`Sparse array at ${i}`);
        }
        items.push(jcsValue(v[i], seen));
      }
      return `[${items.join(",")}]`;
    }
    const entries = Object.entries(v)
      .filter(([, val]) => val !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, val]) => `${jcsString(k)}:${jcsValue(val, seen)}`).join(",")}}`;
  } finally {
    seen.delete(v);
  }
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
  schema: Schema.Codec<Payload>,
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
  return jcsValue(value, new Set());
}

export function parseLogicLessTemplate<Payload>(
  template: string,
  payloadSchema: Schema.Codec<Payload>,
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
  readonly payloadSchema: Schema.Codec<Payload>;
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
