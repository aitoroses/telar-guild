import { createHash } from "node:crypto";
import * as Schema from "effect/Schema";
import { CanonicalJsonError, canonicalJcs, type CanonicalJson } from "../../primitives/index.ts";
import { validateSpecAgainstPublishedSchema } from "./schema-validate.ts";
import {
  CompiledVersionSchema,
  Sha256Hex,
  type CompiledVersion,
  type TelarSpecV1,
} from "./types.ts";

export { CanonicalJsonError, canonicalJcs, type CanonicalJson };

const decHex = Schema.decodeUnknownSync(Sha256Hex);
const decVer = Schema.decodeUnknownSync(CompiledVersionSchema);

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
