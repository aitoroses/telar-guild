import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as AST from "effect/SchemaAST";
import { CanonicalJsonError, canonicalJcs } from "../../primitives/index.ts";
import { finiteNumber, positiveInt, validatorId } from "./builder.ts";
import type {
  Audience,
  FiniteNumber,
  JsonValue,
  PositiveInt,
  SchemaAnnotations,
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
  readonly requireStringAudience?: boolean;
}
interface LowerCtx {
  readonly refBySchema: ReadonlyMap<unknown, SchemaName>;
  readonly refByAst: ReadonlyMap<AST.AST, SchemaName>;
  readonly requireStringAudience: boolean;
}
type FilterNode = AST.Filter<unknown>;

const isNode = (v: unknown): v is object => Predicate.isObject(v) || Predicate.isFunction(v);
const readRecord = (v: unknown): Readonly<Record<string, unknown>> | undefined =>
  Predicate.isObject(v) && !Array.isArray(v) ? v : undefined;
const readProp = (node: unknown, key: string): unknown =>
  isNode(node) ? Reflect.get(node, key) : undefined;

function flattenChecks(checks: AST.Checks | undefined): readonly FilterNode[] {
  if (checks === undefined) return [];
  const out: FilterNode[] = [];
  const visit = (item: AST.Check<unknown>): void => {
    if (item["_tag"] === "Filter") out.push(item);
    else for (const child of item.checks) visit(child);
  };
  for (const c of checks) visit(c);
  return out;
}

function readRep(filter: FilterNode): {
  readonly id?: string;
  readonly payload?: Readonly<Record<string, unknown>>;
} {
  const rep = readRecord(readRecord(filter.annotations)?.["representation"]);
  const id = typeof rep?.["id"] === "string" ? rep["id"] : undefined;
  const payload = readRecord(rep?.["payload"]);
  return { ...(id !== undefined ? { id } : {}), ...(payload !== undefined ? { payload } : {}) };
}

function toJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return value;
  }
  if (Array.isArray(value)) return value.map(toJsonValue);
  const rec = readRecord(value);
  if (rec !== undefined) {
    return Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, toJsonValue(v)]));
  }
  throw new LowerSchemaError(`Unsupported non-JSON example value of type ${typeof value}`);
}

function parseValidatorId(raw: unknown): ValidatorId {
  if (typeof raw !== "string") {
    throw new LowerSchemaError(`Invalid telarValidator annotation ${JSON.stringify(raw)}`);
  }
  try {
    return validatorId(raw);
  } catch {
    throw new LowerSchemaError(`Invalid telarValidator annotation ${JSON.stringify(raw)}`);
  }
}

function extractNodeAnnotations(
  ast: AST.AST,
  allowValidator: boolean,
): { readonly annotations: SchemaAnnotations; readonly validator?: ValidatorId } {
  const sources = [
    readRecord(ast.annotations),
    ...flattenChecks(ast.checks).map((c) => readRecord(c.annotations)),
  ].filter((s): s is Readonly<Record<string, unknown>> => s !== undefined);
  let description: string | undefined;
  let examples: readonly JsonValue[] | undefined;
  let audience: Audience | undefined;
  let validator: ValidatorId | undefined;
  for (const src of sources) {
    if (src["description"] !== undefined) {
      if (typeof src["description"] !== "string" || src["description"].length === 0) {
        throw new LowerSchemaError(
          `Invalid description annotation ${JSON.stringify(src["description"])}`,
        );
      }
      description = src["description"];
    }
    if (src["examples"] !== undefined) {
      if (!Array.isArray(src["examples"])) {
        throw new LowerSchemaError("examples annotation must be an array");
      }
      try {
        canonicalJcs(src["examples"]);
      } catch (err: unknown) {
        if (err instanceof CanonicalJsonError) throw new LowerSchemaError(err.message);
        throw err;
      }
      examples = src["examples"].map(toJsonValue);
    }
    if (src["telarAudience"] !== undefined) {
      const a = src["telarAudience"];
      if (a !== "person" && a !== "agent") {
        throw new LowerSchemaError(`Invalid telarAudience annotation ${JSON.stringify(a)}`);
      }
      audience = a;
    }
    if (src["telarValidator"] !== undefined) {
      if (!allowValidator)
        throw new LowerSchemaError(`telarValidator unsupported on ${ast["_tag"]}`);
      const parsed = parseValidatorId(src["telarValidator"]);
      if (validator !== undefined && validator !== parsed) {
        throw new LowerSchemaError(`Conflicting telarValidator (${validator}, ${parsed})`);
      }
      validator = parsed;
    }
  }
  return {
    annotations: {
      ...(description !== undefined ? { description } : {}),
      ...(examples !== undefined ? { examples } : {}),
      ...(audience !== undefined ? { audience } : {}),
    },
    ...(validator !== undefined ? { validator } : {}),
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

function unwrapRefWrapper(node: unknown): unknown {
  if (!Schema.isSchema(node) || !("schema" in node) || "identifier" in node) return undefined;
  const inner = readProp(node, "schema");
  if (!Schema.isSchema(inner)) return undefined;
  return node.ast === Schema.optionalKey(inner).ast || node.ast === Schema.mutableKey(inner).ast
    ? inner
    : undefined;
}

function extractOuterBrand(node: unknown): string | undefined {
  for (let cur: unknown = node; isNode(cur); cur = unwrapRefWrapper(cur)) {
    const id: unknown = Reflect.get(cur, "identifier");
    if ("schema" in cur && typeof id === "string" && id.length > 0) return id;
  }
  return undefined;
}

function unwrapSchemaWrapper(node: unknown): unknown {
  let cur: unknown = node;
  while (isNode(cur) && "schema" in cur) cur = Reflect.get(cur, "schema");
  return cur;
}

function findRef(ast: AST.AST, ctx: LowerCtx, node: unknown): SchemaName | undefined {
  for (let cur: unknown = node; isNode(cur); cur = unwrapRefWrapper(cur)) {
    const bySchema = ctx.refBySchema.get(cur);
    if (bySchema !== undefined) return bySchema;
  }
  return extractOuterBrand(node) === undefined ? ctx.refByAst.get(ast) : undefined;
}

function readPositiveIntBound(
  payload: Readonly<Record<string, unknown>> | undefined,
  key: string,
): PositiveInt {
  const raw = payload?.[key];
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 1) {
    throw new LowerSchemaError(`Invalid positive integer bound for ${key}`);
  }
  return positiveInt(raw);
}

function lowerString(ast: AST.String, ctx: LowerCtx, outerBrand?: string): TypeSchema {
  let nonEmpty = false;
  let maxLength: PositiveInt | undefined;
  for (const filter of flattenChecks(ast.checks)) {
    const rep = readRep(filter);
    if (rep.id === "effect/schema/isMinLength" && rep.payload?.["minLength"] === 1) {
      nonEmpty = true;
      continue;
    }
    if (rep.id === "effect/schema/isMaxLength") {
      const bound = readPositiveIntBound(rep.payload, "maxLength");
      maxLength = maxLength === undefined || bound < maxLength ? bound : maxLength;
      continue;
    }
    const filterValidator = readRecord(filter.annotations)?.["telarValidator"];
    if (rep.id === undefined && typeof filterValidator === "string") {
      continue;
    }
    throw new LowerSchemaError(`Unsupported string filter ${JSON.stringify(rep.id ?? "custom")}`);
  }
  const { annotations, validator } = extractNodeAnnotations(ast, true);
  if (ctx.requireStringAudience && annotations.audience === undefined) {
    throw new LowerSchemaError(
      'String node in message payload must declare telarAudience ("person" or "agent")',
    );
  }
  const brand = readBrand(ast, outerBrand);
  return {
    kind: "string",
    ...(brand !== undefined ? { brand } : {}),
    ...(nonEmpty ? { nonEmpty: true } : {}),
    ...(maxLength !== undefined ? { maxLength } : {}),
    ...(validator !== undefined ? { validator } : {}),
    ...annotations,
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

const maxBound = (a: FiniteNumber | undefined, b: FiniteNumber): FiniteNumber =>
  a === undefined || b > a ? b : a;
const minBound = (a: FiniteNumber | undefined, b: FiniteNumber): FiniteNumber =>
  a === undefined || b < a ? b : a;

function lowerNumber(ast: AST.Number, outerBrand?: string): TypeSchema {
  let hasFinite = false;
  let integer = false;
  let min: FiniteNumber | undefined;
  let max: FiniteNumber | undefined;
  let exclusiveMin: FiniteNumber | undefined;
  let exclusiveMax: FiniteNumber | undefined;
  for (const filter of flattenChecks(ast.checks)) {
    const rep = readRep(filter);
    if (rep.id === "effect/schema/isFinite") hasFinite = true;
    else if (rep.id === "effect/schema/isInt") {
      hasFinite = true;
      integer = true;
    } else if (rep.id === "effect/schema/isGreaterThanOrEqualTo") {
      min = maxBound(min, readNumericBound(rep.payload, "minimum"));
    } else if (rep.id === "effect/schema/isLessThanOrEqualTo") {
      max = minBound(max, readNumericBound(rep.payload, "maximum"));
    } else if (rep.id === "effect/schema/isGreaterThan") {
      exclusiveMin = maxBound(exclusiveMin, readNumericBound(rep.payload, "exclusiveMinimum"));
    } else if (rep.id === "effect/schema/isLessThan") {
      exclusiveMax = minBound(exclusiveMax, readNumericBound(rep.payload, "exclusiveMaximum"));
    } else {
      throw new LowerSchemaError(`Unsupported number filter ${JSON.stringify(rep.id ?? "custom")}`);
    }
  }
  if (!hasFinite) {
    throw new LowerSchemaError("Number schema must require Finite or Int in telar.spec/1");
  }
  const { annotations } = extractNodeAnnotations(ast, false);
  const brand = readBrand(ast, outerBrand);
  return {
    kind: "number",
    ...(brand !== undefined ? { brand } : {}),
    ...(integer ? { integer: true } : {}),
    ...(min !== undefined ? { min } : {}),
    ...(max !== undefined ? { max } : {}),
    ...(exclusiveMin !== undefined ? { exclusiveMin } : {}),
    ...(exclusiveMax !== undefined ? { exclusiveMax } : {}),
    ...annotations,
  };
}

function lowerBoolean(ast: AST.Boolean, outerBrand?: string): TypeSchema {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Boolean filters are unsupported in telar.spec/1");
  }
  const { annotations } = extractNodeAnnotations(ast, false);
  const brand = readBrand(ast, outerBrand);
  return { kind: "boolean", ...(brand !== undefined ? { brand } : {}), ...annotations };
}

function lowerLiteral(ast: AST.Literal): TypeSchema {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Literal filters are unsupported in telar.spec/1");
  }
  const { annotations } = extractNodeAnnotations(ast, false);
  const v = ast.literal;
  if (typeof v === "string" || typeof v === "boolean") {
    return { kind: "literal", value: v, ...annotations };
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    return { kind: "literal", value: finiteNumber(v), ...annotations };
  }
  throw new LowerSchemaError(`Unsupported literal value ${String(v)} in telar.spec/1`);
}

function checkStructFilters(ast: AST.Objects): void {
  for (const filter of flattenChecks(ast.checks)) {
    const raw = readRecord(filter.annotations)?.["telarValidator"];
    if (typeof raw !== "string") {
      throw new LowerSchemaError("Custom struct filter must declare a valid telarValidator");
    }
    parseValidatorId(raw);
  }
}

function lowerObjects(
  ast: AST.Objects,
  ctx: LowerCtx,
  node: unknown,
  omitTag?: string,
): TypeSchema {
  if (ast.indexSignatures.length > 0) {
    throw new LowerSchemaError("Record/index-signature schemas are unsupported in telar.spec/1");
  }
  checkStructFilters(ast);
  const { annotations, validator } = extractNodeAnnotations(ast, true);
  const fieldsNode = readRecord(readProp(unwrapSchemaWrapper(node), "fields"));
  const fields: Record<string, StructFieldDecl> = {};
  for (const prop of ast.propertySignatures) {
    if (typeof prop.name !== "string") {
      throw new LowerSchemaError("Symbol struct keys are unsupported in telar.spec/1");
    }
    if (omitTag !== undefined && prop.name === omitTag) continue;
    const isOptional = prop.type.context?.isOptional === true;
    const fieldSchema = lowerAst(prop.type, ctx, false, fieldsNode?.[prop.name]);
    fields[prop.name] = isOptional
      ? { schema: fieldSchema, optional: true }
      : { schema: fieldSchema };
  }
  return {
    kind: "struct",
    fields,
    ...(validator !== undefined ? { validator } : {}),
    ...annotations,
  };
}

function flattenUnionMembers(
  ast: AST.Union,
  node: unknown,
): readonly { readonly ast: AST.AST; readonly node: unknown }[] {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Union filters are unsupported in telar.spec/1");
  }
  if (ast.encoding !== undefined) {
    throw new LowerSchemaError("Union encoding transformations are unsupported in telar.spec/1");
  }
  const rawMembers = readProp(unwrapSchemaWrapper(node), "members");
  const schemaMembers =
    Array.isArray(rawMembers) && rawMembers.length === ast.types.length ? rawMembers : undefined;
  const out: { readonly ast: AST.AST; readonly node: unknown }[] = [];
  for (let i = 0; i < ast.types.length; i += 1) {
    const member = ast.types[i];
    if (member === undefined) continue;
    const memberNode: unknown = schemaMembers?.[i];
    if (member["_tag"] === "Union") out.push(...flattenUnionMembers(member, memberNode));
    else out.push({ ast: member, node: memberNode });
  }
  return out;
}

function lowerUnion(ast: AST.Union, ctx: LowerCtx, node: unknown): TypeSchema {
  const { annotations } = extractNodeAnnotations(ast, false);
  const members = flattenUnionMembers(ast, node);
  if (members.length === 0)
    throw new LowerSchemaError("Empty union is unsupported in telar.spec/1");
  if (members.every((m) => m.ast["_tag"] === "Literal" && typeof m.ast.literal === "string")) {
    const seen = new Set<string>();
    const values: string[] = [];
    for (const { ast: m } of members) {
      if (m["_tag"] !== "Literal") continue;
      if (m.encoding !== undefined || flattenChecks(m.checks).length > 0) {
        throw new LowerSchemaError("Filtered/encoded enum literals are unsupported");
      }
      const s = m.literal;
      if (typeof s !== "string" || s.length === 0) {
        throw new LowerSchemaError("Enum literal values must be non-empty strings");
      }
      if (seen.has(s)) throw new LowerSchemaError(`Duplicate enum literal ${JSON.stringify(s)}`);
      seen.add(s);
      values.push(s);
    }
    const [first, ...rest] = values;
    if (first === undefined) throw new LowerSchemaError("Empty enum union");
    return { kind: "enum", values: [first, ...rest], ...annotations };
  }
  const variants: Record<string, TypeSchema> = {};
  for (const { ast: member, node: memberNode } of members) {
    if (member["_tag"] !== "Objects") {
      throw new LowerSchemaError(`Non-enum union member must be a struct (got ${member["_tag"]})`);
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
      throw new LowerSchemaError("Union struct member must have a required non-empty string _tag");
    }
    const tagValue = tagProp.type.literal;
    if (Object.hasOwn(variants, tagValue)) {
      throw new LowerSchemaError(`Duplicate union _tag variant ${JSON.stringify(tagValue)}`);
    }
    variants[tagValue] = lowerObjects(member, ctx, memberNode, "_tag");
  }
  return { kind: "union", tag: "_tag", variants, ...annotations };
}

function lowerArrays(ast: AST.Arrays, ctx: LowerCtx, node: unknown): TypeSchema {
  if (flattenChecks(ast.checks).length > 0) {
    throw new LowerSchemaError("Array filters are unsupported in telar.spec/1");
  }
  const { annotations } = extractNodeAnnotations(ast, false);
  if (ast.rest.length !== 1) throw new LowerSchemaError("Fixed tuples are unsupported");
  const restNode = ast.rest[0];
  if (restNode === undefined) throw new LowerSchemaError("Array schema missing rest item");
  const itemNode = readProp(unwrapSchemaWrapper(node), "value");
  const item = lowerAst(restNode, ctx, false, itemNode);
  if (ast.elements.length === 0) return { kind: "array", item, ...annotations };
  if (ast.elements.length === 1) {
    const firstNode = ast.elements[0];
    if (
      firstNode !== undefined &&
      canonicalJcs(lowerAst(firstNode, ctx, false, itemNode)) === canonicalJcs(item)
    ) {
      return { kind: "array", item, nonEmpty: true, ...annotations };
    }
  }
  throw new LowerSchemaError("Heterogeneous or multi-element tuples are unsupported");
}

function lowerAst(ast: AST.AST, ctx: LowerCtx, isRoot: boolean, node: unknown): TypeSchema {
  if (ast.encoding !== undefined) {
    throw new LowerSchemaError(`Encoding transformation on ${ast["_tag"]} is unsupported`);
  }
  if (!isRoot) {
    const refName = findRef(ast, ctx, node);
    if (refName !== undefined) return { kind: "ref", schema: refName };
  }
  const outerBrand = extractOuterBrand(node);
  switch (ast["_tag"]) {
    case "String":
      return lowerString(ast, ctx, outerBrand);
    case "Number":
      return lowerNumber(ast, outerBrand);
    case "Boolean":
      return lowerBoolean(ast, outerBrand);
    case "Literal":
      return lowerLiteral(ast);
    case "Arrays":
      return lowerArrays(ast, ctx, node);
    case "Objects":
      return lowerObjects(ast, ctx, node);
    case "Union":
      return lowerUnion(ast, ctx, node);
    default:
      throw new LowerSchemaError(`Unsupported Effect Schema AST node ${ast["_tag"]}`);
  }
}

export function assertMessagePayloadAudience(
  schemas: Readonly<Record<string, TypeSchema>>,
  rootSchema: SchemaName,
): void {
  const visited = new Set<string>([rootSchema]);
  const walk = (node: TypeSchema, at: string): void => {
    if (node.kind === "string") {
      if (node.audience === undefined) {
        throw new LowerSchemaError(
          `Message payload string at ${at} must declare audience ("person" or "agent")`,
        );
      }
    } else if (node.kind === "array") {
      walk(node.item, `${at}[]`);
    } else if (node.kind === "struct") {
      for (const [k, f] of Object.entries(node.fields)) walk(f.schema, `${at}.${k}`);
    } else if (node.kind === "union") {
      for (const [k, v] of Object.entries(node.variants)) walk(v, `${at}<${k}>`);
    } else if (node.kind === "ref" && !visited.has(node.schema)) {
      visited.add(node.schema);
      const target = schemas[node.schema];
      if (target === undefined) {
        throw new LowerSchemaError(`Message payload references unknown schema ${node.schema}`);
      }
      walk(target, `${at}->${node.schema}`);
    }
  };
  const root = schemas[rootSchema];
  if (root === undefined)
    throw new LowerSchemaError(`Unknown message payload schema ${rootSchema}`);
  walk(root, rootSchema);
}

export function lowerEffectSchema(schema: Schema.Top, options?: LowerSchemaOptions): TypeSchema {
  const refBySchema = new Map<unknown, SchemaName>();
  const refByAst = new Map<AST.AST, SchemaName>();
  if (options?.refs !== undefined) {
    for (const [refSchema, name] of options.refs) {
      if (refSchema.ast.encoding !== undefined) continue;
      refBySchema.set(refSchema, name);
      if (extractOuterBrand(refSchema) === undefined) {
        const opt = Schema.optionalKey(refSchema);
        for (const a of [
          refSchema.ast,
          opt.ast,
          Schema.mutableKey(refSchema).ast,
          Schema.mutableKey(opt).ast,
        ]) {
          if (!refByAst.has(a)) refByAst.set(a, name);
        }
      }
    }
  }
  return lowerAst(
    schema.ast,
    {
      refBySchema,
      refByAst,
      requireStringAudience: options?.requireStringAudience === true,
    },
    true,
    schema,
  );
}
