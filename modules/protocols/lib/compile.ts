import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";
import { validateSpecAgainstPublishedSchema } from "./schema-validate.ts";
import {
  CompiledVersionSchema,
  Sha256Hex,
  type CompiledVersion,
  type TelarSpecV1,
} from "./types.ts";

declare const CANONICAL_JSON_BRAND: unique symbol;
export type CanonicalJson = string & { readonly [CANONICAL_JSON_BRAND]: "CanonicalJson" };

const isCanonical = (v: string): v is CanonicalJson => v.length > 0;
const decHex = Schema.decodeUnknownSync(Sha256Hex);
const decVer = Schema.decodeUnknownSync(CompiledVersionSchema);
const ESC_CHARS = '"\\\b\f\n\r\t';
const ESC_REPL = ['\\"', "\\\\", "\\b", "\\f", "\\n", "\\r", "\\t"];

export class CanonicalJsonError extends Error {
  override readonly name: string = "CanonicalJsonError";
}

function jcsStr(v: string): string {
  let out = '"';
  for (let i = 0; i < v.length; i += 1) {
    const c = v.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const n = i + 1 < v.length ? v.charCodeAt(i + 1) : -1;
      if (n >= 0xdc00 && n <= 0xdfff) {
        out += v.slice(i, i + 2);
        i += 1;
        continue;
      }
      throw new CanonicalJsonError(`Lone high surrogate at ${i}`);
    }
    if (c >= 0xdc00 && c <= 0xdfff) throw new CanonicalJsonError(`Lone low surrogate at ${i}`);
    const ch = v[i] ?? "";
    const ei = ESC_CHARS.indexOf(ch);
    out +=
      ei >= 0 ? (ESC_REPL[ei] ?? ch) : c < 0x20 ? `\\u00${c.toString(16).padStart(2, "0")}` : ch;
  }
  return `${out}"`;
}

function jcsVal(v: unknown, seen: Set<object>): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new CanonicalJsonError(`Non-finite: ${String(v)}`);
    return Object.is(v, -0) || v === 0 ? "0" : String(v);
  }
  if (typeof v === "string") return jcsStr(v);
  if (typeof v !== "object") throw new CanonicalJsonError(`Unsupported: ${typeof v}`);
  if (seen.has(v)) throw new CanonicalJsonError("Circular reference");
  seen.add(v);
  try {
    if (Array.isArray(v)) {
      const parts: string[] = [];
      for (let i = 0; i < v.length; i += 1) {
        if (!Object.hasOwn(v, i) || v[i] === undefined)
          throw new CanonicalJsonError(`Sparse at ${i}`);
        parts.push(jcsVal(v[i], seen));
      }
      return `[${parts.join(",")}]`;
    }
    const proto: unknown = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null)
      throw new CanonicalJsonError("Non-plain object");
    const entries = Object.entries(v)
      .filter(([, x]) => x !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, x]) => `${jcsStr(k)}:${jcsVal(x, seen)}`).join(",")}}`;
  } finally {
    seen.delete(v);
  }
}

export function canonicalJcs(value: unknown): CanonicalJson {
  const s = jcsVal(value, new Set());
  if (!isCanonical(s)) throw new CanonicalJsonError("Empty output");
  return s;
}

const sha256 = (c: CanonicalJson): typeof Sha256Hex.Type =>
  decHex(createHash("sha256").update(c, "utf8").digest("hex"));

export class CompiledSpec {
  readonly #spec: TelarSpecV1;
  readonly canonical: CanonicalJson;
  readonly casesCanonical: CanonicalJson;
  readonly rosterCanonical: CanonicalJson;
  readonly version: CompiledVersion;
  constructor(
    s: TelarSpecV1,
    c: CanonicalJson,
    cc: CanonicalJson,
    rc: CanonicalJson,
    v: CompiledVersion,
  ) {
    this.#spec = s;
    this.canonical = c;
    this.casesCanonical = cc;
    this.rosterCanonical = rc;
    this.version = v;
  }
  get spec(): TelarSpecV1 {
    return this.#spec;
  }
}

export function compileSpec(spec: TelarSpecV1): CompiledSpec {
  validateSpecAgainstPublishedSchema(spec);
  const { roster, ...casesPart } = spec;
  const [c, cc, rc] = [canonicalJcs(spec), canonicalJcs(casesPart), canonicalJcs(roster)];
  const version = decVer({ specHash: sha256(c), casesHash: sha256(cc), rosterHash: sha256(rc) });
  return new CompiledSpec(spec, c, cc, rc, version);
}

export const hashSpec = (spec: TelarSpecV1): CompiledVersion => compileSpec(spec).version;
