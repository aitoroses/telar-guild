import * as Predicate from "effect/Predicate";
import type * as Schema from "effect/Schema";
import type * as AST from "effect/SchemaAST";
import { finiteNumber, validatorId } from "./builder.ts";
import { canonicalJcs } from "./compile.ts";
import type {
  FiniteNumber,
  SchemaName,
  StructFieldDecl,
  TypeSchema,
  ValidatorId,
} from "./types.ts";

export class LowerSchemaError extends Error {
  override readonly name: string = "LowerSchemaError";
}

export interface LowerSchemaOptions {
  readonly refs?: ReadonlyMap<Schema.Top, SchemaName>;
}

type FilterNode = AST.Filter<unknown>;

function readRecord(v: unknown): Readonly<Record<string, unknown>> | undefined {
  return Predicate.isObject(v) && !Array.isArray(v) ? v : undefined;
}

function flattenChecks(checks: AST.Checks | undefined): readonly FilterNode[] {
  if (checks === undefined) return [];
  const out: FilterNode[] = [];
  const visit = (item: AST.Check<unknown>): void => {
    if (item["_tag"] === "Filter") {
      out.push(item);
    } else {
      for (const child of item.checks) visit(child);
    }
  };
  for (const c of checks) visit(c);
  return out;
}

function readRep(filter: FilterNode): {
  readonly id?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
} {
  const ann = readRecord(filter.annotations);
  const rep = readRecord(ann?.["representation"]);
  const id = typeof rep?.["id"] === "string" ? rep["id"] : undefined;
  const payload = readRecord(rep?.["payload"]);
  return {
    ...(id !== undefined ? { id } : {}),
    ...(payload !== undefined ? { payload } : {}),
  };
}

function readBrand(ast: AST.AST, outerBrand?: string): string | undefined {
  let raw = readRecord(ast.annotations)?.["brand"];
  if (raw === undefined && ast.checks !== undefined) {
    for (const check of flattenChecks(ast.checks)) {
      const checkBrand = readRecord(check.annotations)?.["brand"];
      if (checkBrand !== undefined) raw = checkBrand;
    }
  }
  if (raw === undefined) raw = outerBrand;
  if (raw === undefined) return undefined;
  if (typeof raw !== "string" || raw.length === 0) {
    throw new LowerSchemaError(`Invalid brand annotation ${JSON.stringify(raw)}`);
  }
  return raw;
}

function extractOuterBrand(schema: Schema.Top): string | undefined {
  if (!Predicate.isObject(schema) && !Predicate.isFunction(schema)) return undefined;
  const id: unknown = Reflect.get(schema, "identifier");
  if ("schema" in schema && typeof id === "string" && id.length > 0) {
    return id;
  }
  return undefined;
}

function findRef(ast: AST.AST, refByAst: ReadonlyMap<AST.AST, SchemaName>): SchemaName | undefined {
  const direct = refByAst.get(ast);
  if (direct !== undefined) return direct;
  if (ast.context?.isOptional !== true) return undefined;
  for (const [refAst, name] of refByAst) {
    if (refAst["_tag"] !== ast["_tag"]) continue;
    if (
      ast["_tag"] === "Objects" &&
      refAst["_tag"] === "Objects" &&
      ast.propertySignatures === refAst.propertySignatures &&
      ast.checks === refAst.checks
    ) {
      return name;
    }
    if (ast["_tag"] === "Union" && refAst["_tag"] === "Union" && ast.types === refAst.types) {
      return name;
    }
  }
  return undefined;
}

function lowerString(ast: AST.String, outerBrand?: string): TypeSchema {
  let nonEmpty = false;
  for (const filter of flattenChecks(ast.checks)) {
    const rep = readRep(filter);
    if (rep.id === "effect/schema/isMinLength" && rep.payload?.["minLength"] === 1) {
      nonEmpty = true;
      continue;
    }
    throw new LowerSchemaError(
      `Unsupported string filter ${JSON.stringify(rep.id ?? "custom")} in telar.spec/1`,
    );
  }
  const brand = readBrand(ast, outerBrand);
  return {
    kind: "string",
    ...(brand !== undefined ? { brand } : {}),
    ...(nonEmpty ? { nonEmpty: true } : {}),
  };
}

function readNumericBound(
  payload: Readonly<Record<string, unknown>> | undefined,
  key: string,
): FiniteNumber {
  const raw = payload?.[key];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    throw new LowerSchemaError(`Invalid numeric bound for ${key}`);
  }
  return finiteNumber(raw);
}

function lowerNumber(ast: AST.Number, outerBrand?: string): TypeSchema {
  let hasFinite = false;
  let integer = false;
  let min: FiniteNumber | undefined;
  let max: FiniteNumber | undefined;
  let exclusiveMin: FiniteNumber | undefined;
  let exclusiveMax: FiniteNumber | undefined;
  for (const filter of flattenChecks(ast.checks)) {
    const rep = readRep(filter);
    if (rep.id === "effect/schema/isFinite") {
      hasFinite = true;
    } else if (rep.id === "effect/schema/isInt") {
      hasFinite = true;
      integer = true;
    } else if (rep.id === "effect/schema/isGreaterThanOrEqualTo") {
      min = readNumericBound(rep.payload, "minimum");
    } else if (rep.id === "effect/schema/isLessThanOrEqualTo") {
      max = readNumericBound(rep.payload, "maximum");
    } else if (rep.id === "effect/schema/isGreaterThan") {
      exclusiveMin = readNumericBound(rep.payload, "exclusiveMinimum");
    } else if (rep.id === "effect/schema/isLessThan") {
      exclusiveMax = readNumericBound(rep.payload, "exclusiveMaximum");
    } else {
      throw new LowerSchemaError(
        `Unsupported number filter ${JSON.stringify(rep.id ?? "custom")} in telar.spec/1`,
      );
    }
  }
  if (!hasFinite) {
    throw new LowerSchemaError("Number schema must require Finite or Int in telar.spec/1");
  }
  const brand = readBrand(ast, outerBrand);
  return {
    kind: "number",
    ...(brand !== undefined ? { brand } : {}),
    ...(integer ? { integer: true } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(exclusiveMin !== undefined ? { exclusiveMin } : {}),
    ...(exclusiveMax !== undefined ? { exclusiveMax } : {}),
  };
}

function lowerBoolean(ast: AST.Boolean, outerBrand?: string): TypeSchema {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Boolean filters are unsupported in telar.spec/1");
  }
  const brand = readBrand(ast, outerBrand);
  return { kind: "boolean", ...(brand !== undefined ? { brand } : {}) };
}

function lowerLiteral(ast: AST.Literal): TypeSchema {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Literal filters are unsupported in telar.spec/1");
  }
  const v = ast.literal;
  if (typeof v === "string" || typeof v === "boolean") {
    return { kind: "literal", value: v };
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    return { kind: "literal", value: finiteNumber(v) };
  }
  throw new LowerSchemaError(`Unsupported literal value ${String(v)} in telar.spec/1`);
}

function extractStructValidator(ast: AST.Objects): ValidatorId | undefined {
  let found: ValidatorId | undefined;
  for (const filter of flattenChecks(ast.checks)) {
    const ann = readRecord(filter.annotations);
    const raw = ann?.["telarValidator"];
    if (typeof raw !== "string") {
      throw new LowerSchemaError(
        "Custom struct filter must declare a valid telarValidator annotation",
      );
    }
    let parsed: ValidatorId;
    try {
      parsed = validatorId(raw);
    } catch {
      throw new LowerSchemaError(`Invalid telarValidator annotation ${JSON.stringify(raw)}`);
    }
    if (found !== undefined && found !== parsed) {
      throw new LowerSchemaError(
        `Struct declares multiple conflicting telarValidator annotations (${found}, ${parsed})`,
      );
    }
    found = parsed;
  }
  return found;
}

function lowerObjects(
  ast: AST.Objects,
  refByAst: ReadonlyMap<AST.AST, SchemaName>,
  omitTag?: string,
): TypeSchema {
  if (ast.indexSignatures.length > 0) {
    throw new LowerSchemaError("Record/index-signature schemas are unsupported in telar.spec/1");
  }
  const validator = extractStructValidator(ast);
  const fields: Record<string, StructFieldDecl> = {};
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== "string") {
      throw new LowerSchemaError("Symbol struct keys are unsupported in telar.spec/1");
    }
    if (omitTag !== undefined && prop.name === omitTag) continue;
    const isOptional = prop.type.context?.isOptional === true;
    const fieldSchema = lowerAst(prop.type, refByAst, false);
    fields[prop.name] = isOptional
      ? { schema: fieldSchema, optional: true }
      : { schema: fieldSchema };
  }
  return {
    kind: "struct",
    fields,
    ...(validator !== undefined ? { validator } : {}),
  };
}

function flattenUnionMembers(ast: AST.Union): readonly AST.AST[] {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Union filters are unsupported in telar.spec/1");
  }
  if (ast.encoding !== undefined) {
    throw new LowerSchemaError("Union encoding transformations are unsupported in telar.spec/1");
  }
  const out: AST.AST[] = [];
  for (const member of ast.types) {
    if (member["_tag"] === "Union") {
      out.push(...flattenUnionMembers(member));
    } else {
      out.push(member);
    }
  }
  return out;
}

function lowerUnion(ast: AST.Union, refByAst: ReadonlyMap<AST.AST, SchemaName>): TypeSchema {
  const members = flattenUnionMembers(ast);
  if (members.length === 0) {
    throw new LowerSchemaError("Empty union is unsupported in telar.spec/1");
  }
  if (
    members.every((m): m is AST.Literal => m["_tag"] === "Literal" && typeof m.literal === "string")
  ) {
    const seen = new Set<string>();
    const values: string[] = [];
    for (const m of members) {
      if (m.encoding !== undefined || flattenChecks(m.checks).length > 0) {
        throw new LowerSchemaError(
          "Filtered/encoded enum literals are unsupported in telar.spec/1",
        );
      }
      const s = m.literal;
      if (typeof s !== "string" || s.length === 0) {
        throw new LowerSchemaError("Enum literal values must be non-empty strings");
      }
      if (seen.has(s)) {
        throw new LowerSchemaError(`Duplicate enum literal ${JSON.stringify(s)}`);
      }
      seen.add(s);
      values.push(s);
    }
    const [first, ...rest] = values;
    if (first === undefined) throw new LowerSchemaError("Empty enum union");
    return { kind: "enum", values: [first, ...rest] };
  }
  const variants: Record<string, TypeSchema> = {};
  for (const member of members) {
    if (member["_tag"] !== "Objects") {
      throw new LowerSchemaError(
        `Non-enum union member must be a _tag-discriminated struct (got ${member["_tag"]})`,
      );
    }
    if (member.encoding !== undefined) {
      throw new LowerSchemaError("Encoded union member is unsupported in telar.spec/1");
    }
    const tagProp = member.propertySignatures.find((p) => p.name === "_tag");
    if (
      tagProp === undefined ||
      tagProp.type.context?.isOptional === true ||
      tagProp.type["_tag"] !== "Literal" ||
      typeof tagProp.type.literal !== "string" ||
      tagProp.type.literal.length === 0
    ) {
      throw new LowerSchemaError(
        "Union struct member must have a required non-empty string literal _tag",
      );
    }
    const tagValue = tagProp.type.literal;
    if (Object.hasOwn(variants, tagValue)) {
      throw new LowerSchemaError(`Duplicate union _tag variant ${JSON.stringify(tagValue)}`);
    }
    variants[tagValue] = lowerObjects(member, refByAst, "_tag");
  }
  return { kind: "union", tag: "_tag", variants };
}

function lowerArrays(ast: AST.Arrays, refByAst: ReadonlyMap<AST.AST, SchemaName>): TypeSchema {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Array filters are unsupported in telar.spec/1");
  }
  if (ast.rest.length !== 1) {
    throw new LowerSchemaError("Fixed tuples are unsupported in telar.spec/1");
  }
  const restNode = ast.rest[0];
  if (restNode === undefined) {
    throw new LowerSchemaError("Array schema missing rest item");
  }
  const item = lowerAst(restNode, refByAst, false);
  if (ast.elements.length === 0) {
    return { kind: "array", item };
  }
  if (ast.elements.length === 1) {
    const firstNode = ast.elements[0];
    if (
      firstNode !== undefined &&
      canonicalJcs(lowerAst(firstNode, refByAst, false)) === canonicalJcs(item)
    ) {
      return { kind: "array", item, nonEmpty: true };
    }
  }
  throw new LowerSchemaError(
    "Heterogeneous or multi-element tuples are unsupported in telar.spec/1",
  );
}

function lowerAst(
  ast: AST.AST,
  refByAst: ReadonlyMap<AST.AST, SchemaName>,
  isRoot: boolean,
  outerBrand?: string,
): TypeSchema {
  if (!isRoot) {
    const refName = findRef(ast, refByAst);
    if (refName !== undefined) return { kind: "ref", schema: refName };
  }
  if (ast.encoding !== undefined) {
    throw new LowerSchemaError(
      `Encoding transformation on ${ast["_tag"]} is unsupported in telar.spec/1`,
    );
  }
  switch (ast["_tag"]) {
    case "String":
      return lowerString(ast, outerBrand);
    case "Number":
      return lowerNumber(ast, outerBrand);
    case "Boolean":
      return lowerBoolean(ast, outerBrand);
    case "Literal":
      return lowerLiteral(ast);
    case "Arrays":
      return lowerArrays(ast, refByAst);
    case "Objects":
      return lowerObjects(ast, refByAst);
    case "Union":
      return lowerUnion(ast, refByAst);
    default:
      throw new LowerSchemaError(
        `Unsupported Effect Schema AST node ${ast["_tag"]} in telar.spec/1`,
      );
  }
}

export function lowerEffectSchema(schema: Schema.Top, options?: LowerSchemaOptions): TypeSchema {
  const refByAst = new Map<AST.AST, SchemaName>();
  if (options?.refs !== undefined) {
    for (const [refSchema, name] of options.refs) {
      refByAst.set(refSchema.ast, name);
    }
  }
  return lowerAst(schema.ast, refByAst, true, extractOuterBrand(schema));
}
