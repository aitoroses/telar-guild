import * as Schema from "effect/Schema";
import type * as AST from "effect/SchemaAST";

const KEY = "telarMaxScalarLength" as const;

export function countUnicodeScalars(value: string): number | undefined {
  let count = 0;
  for (const ch of value) {
    if (ch.length === 1 && ch.charCodeAt(0) >= 0xd800 && ch.charCodeAt(0) <= 0xdfff)
      return undefined;
    count += 1;
  }
  return count;
}

export const maxScalarLength = (max: number): AST.Filter<string> =>
  Schema.makeFilter<string>(
    (v) => {
      const n = countUnicodeScalars(v);
      return n !== undefined && n <= max;
    },
    { identifier: "maxScalarLength", [KEY]: max },
  );

export const readMaxScalarLength = (ann: Readonly<Record<string, unknown>> | undefined): unknown =>
  ann?.[KEY];
