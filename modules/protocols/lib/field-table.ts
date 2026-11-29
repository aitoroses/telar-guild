import type * as Schema from "effect/Schema";
import { structSchema } from "./builder.ts";
import { lowerEffectSchema, type LowerSchemaOptions } from "./lower-schema.ts";
import type {
  EngineManagedFieldPolicy,
  FieldByFieldDecl,
  JsonValue,
  StructFieldDecl,
  TypeSchema,
} from "./types.ts";

export type CallerFieldSpec = {
  readonly owner: "caller";
  readonly schema: Schema.Top;
  readonly optional?: true;
};

export type EngineFieldSpec =
  | {
      readonly owner: "engine";
      readonly schema: Schema.Top;
      readonly optional?: true;
      readonly default?: JsonValue;
      readonly byField?: undefined;
      readonly allowFromParentEffect: boolean;
    }
  | {
      readonly owner: "engine";
      readonly schema: Schema.Top;
      readonly optional?: undefined;
      readonly byField: FieldByFieldDecl;
      readonly default: JsonValue;
      readonly allowFromParentEffect: false;
    };

export type ProtocolFieldSpec = CallerFieldSpec | EngineFieldSpec;
export type ProtocolFieldTable = Readonly<Record<string, ProtocolFieldSpec>>;

export interface CaseHeadField {
  readonly field: string;
  readonly required: boolean;
}

export function fieldOfSchema(
  table: ProtocolFieldTable,
  schema: Schema.Top,
): CaseHeadField | undefined {
  for (const [field, spec] of Object.entries(table)) {
    if (spec.schema === schema) return { field, required: spec.optional !== true };
  }
  return undefined;
}

export function byFieldEngine<V extends JsonValue>(
  field: string,
  schema: Schema.Top,
  values: Readonly<Record<string, V>>,
  defaultValue: V,
): EngineFieldSpec {
  return {
    owner: "engine",
    schema,
    byField: { field, values },
    default: defaultValue,
    allowFromParentEffect: false,
  };
}

export interface CompiledProtocolFields {
  readonly openData: TypeSchema;
  readonly data: TypeSchema;
  readonly engineManagedFields: Readonly<Record<string, EngineManagedFieldPolicy>>;
}

export function compileProtocolFieldTable(
  table: ProtocolFieldTable,
  options?: LowerSchemaOptions,
): CompiledProtocolFields {
  const openFields: Record<string, StructFieldDecl> = {};
  const dataFields: Record<string, StructFieldDecl> = {};
  const engineManagedFields: Record<string, EngineManagedFieldPolicy> = {};

  for (const [name, spec] of Object.entries(table)) {
    const refName = options?.refs?.get(spec.schema);
    const lowered: TypeSchema =
      refName !== undefined
        ? { kind: "ref", schema: refName }
        : lowerEffectSchema(spec.schema, options);
    const decl: StructFieldDecl =
      spec.optional === true ? { schema: lowered, optional: true } : { schema: lowered };
    dataFields[name] = decl;
    if (spec.owner === "caller") {
      openFields[name] = decl;
    } else if (spec.byField !== undefined) {
      engineManagedFields[name] = {
        byField: spec.byField,
        default: spec.default,
        allowFromParentEffect: false,
      };
    } else {
      engineManagedFields[name] = {
        ...(spec.default !== undefined ? { default: spec.default } : {}),
        allowFromParentEffect: spec.allowFromParentEffect,
      };
    }
  }

  return Object.freeze({
    openData: structSchema(openFields),
    data: structSchema(dataFields),
    engineManagedFields,
  });
}
