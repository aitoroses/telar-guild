import { compile, defineClass, installation, type AnyProtocol, type AnyRole } from "telar/spec";
import { validateSpecAgainstPublishedSchema } from "./schema-validate.ts";
import type { TelarSpecV1 } from "./types.ts";

// During the port, migrated protocols join the existing installation as wire data.
export function compileProtocolFragment(
  root: AnyProtocol,
  roles: readonly [AnyRole, ...AnyRole[]],
  protocols: readonly AnyProtocol[] = [root],
): Pick<TelarSpecV1, "protocols" | "schemas" | "checks"> {
  const governedBy = defineClass("fragment", { authorized: [roles[0]] });
  const spec: unknown = compile(
    installation({
      name: "fragment",
      root,
      protocols,
      roles,
      classes: [governedBy],
      governedBy,
      roster: { seating: {}, caps: {} },
    }),
  );
  validateFragment(spec);
  const { checks, protocols: compiled, schemas } = spec;
  return { checks, protocols: compiled, schemas };
}

function validateFragment(spec: unknown): asserts spec is TelarSpecV1 {
  validateSpecAgainstPublishedSchema(spec);
}
