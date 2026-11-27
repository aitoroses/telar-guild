import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";
import {
  CanonicalJsonSchema,
  CompiledVersionSchema,
  Sha256Hex,
  type CanonicalJson,
  type CompiledVersion,
  type TelarSpecV1,
} from "./types.ts";

const decodeCanonicalJson = Schema.decodeUnknownSync(CanonicalJsonSchema);
const decodeSha256Hex = Schema.decodeUnknownSync(Sha256Hex);
const decodeCompiledVersion = Schema.decodeUnknownSync(CompiledVersionSchema);

const JCS_ESCAPES: Readonly<Record<number, string>> = {
  0x22: '\\"',
  0x5c: "\\\\",
  0x08: "\\b",
  0x0c: "\\f",
  0x0a: "\\n",
  0x0d: "\\r",
  0x09: "\\t",
};

export class CanonicalJsonError extends Error {
  override readonly name: string = "CanonicalJsonError";
}

function serializeJcsString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : -1;
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value.slice(i, i + 2);
        i += 1;
        continue;
      }
      throw new CanonicalJsonError(
        `RFC 8785 rejects lone high surrogate U+${code.toString(16).toUpperCase()} at index ${i}`,
      );
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new CanonicalJsonError(
        `RFC 8785 rejects lone low surrogate U+${code.toString(16).toUpperCase()} at index ${i}`,
      );
    }
    const escaped = JCS_ESCAPES[code];
    if (escaped !== undefined) {
      out += escaped;
    } else if (code < 0x20) {
      out += `\\u00${code.toString(16).padStart(2, "0")}`;
    } else {
      out += value[i] ?? "";
    }
  }
  return `${out}"`;
}

function serializeJcsNumber(value: number): string {
  if (!Number.isFinite(value)) {
    throw new CanonicalJsonError(`RFC 8785 rejects non-finite number: ${String(value)}`);
  }
  return Object.is(value, -0) || value === 0 ? "0" : String(value);
}

function serializeJcsValue(value: unknown, seen: Set<object>): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number") {
    return serializeJcsNumber(value);
  }
  if (typeof value === "string") {
    return serializeJcsString(value);
  }
  if (typeof value !== "object") {
    throw new CanonicalJsonError(`RFC 8785 rejects unsupported value type: ${typeof value}`);
  }
  if (seen.has(value)) {
    throw new CanonicalJsonError("RFC 8785 cannot serialize circular reference");
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value
        .map((elem: unknown, index) => {
          if (elem === undefined) {
            throw new CanonicalJsonError(
              `RFC 8785 rejects undefined array element at index ${index}`,
            );
          }
          return serializeJcsValue(elem, seen);
        })
        .join(",")}]`;
    }
    const entries = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${serializeJcsString(k)}:${serializeJcsValue(v, seen)}`).join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

export function canonicalJcs(value: unknown): CanonicalJson {
  return decodeCanonicalJson(serializeJcsValue(value, new Set()));
}

function sha256OfCanonical(canonical: CanonicalJson): typeof Sha256Hex.Type {
  return decodeSha256Hex(createHash("sha256").update(canonical, "utf8").digest("hex"));
}

interface CompiledSpecParts {
  readonly spec: TelarSpecV1;
  readonly canonical: CanonicalJson;
  readonly casesCanonical: CanonicalJson;
  readonly rosterCanonical: CanonicalJson;
  readonly version: CompiledVersion;
}

export class CompiledSpec {
  readonly #parts: CompiledSpecParts;
  constructor(parts: CompiledSpecParts) {
    this.#parts = parts;
  }
  get spec(): TelarSpecV1 {
    return this.#parts.spec;
  }
  get canonical(): CanonicalJson {
    return this.#parts.canonical;
  }
  get casesCanonical(): CanonicalJson {
    return this.#parts.casesCanonical;
  }
  get rosterCanonical(): CanonicalJson {
    return this.#parts.rosterCanonical;
  }
  get version(): CompiledVersion {
    return this.#parts.version;
  }
}

export function compileSpec(spec: TelarSpecV1): CompiledSpec {
  const { roster, ...casesPart } = spec;
  const canonical = canonicalJcs(spec);
  const casesCanonical = canonicalJcs(casesPart);
  const rosterCanonical = canonicalJcs(roster);
  const version = decodeCompiledVersion({
    specHash: sha256OfCanonical(canonical),
    casesHash: sha256OfCanonical(casesCanonical),
    rosterHash: sha256OfCanonical(rosterCanonical),
  });
  return new CompiledSpec({ spec, canonical, casesCanonical, rosterCanonical, version });
}

export function hashSpec(spec: TelarSpecV1): CompiledVersion {
  return compileSpec(spec).version;
}
