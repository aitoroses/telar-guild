import { compile, defineClass, installation, role, type AnyProtocol } from "telar/spec";
import { validateSpecAgainstPublishedSchema } from "./schema-validate.ts";
import type { TelarSpecV1 } from "./types.ts";

// During the port, the migrated protocols join the existing installation as wire data.
export function compileProtocolFragment(
  root: AnyProtocol,
  roles: readonly [string, ...string[]],
  protocols: readonly AnyProtocol[] = [root],
): Pick<TelarSpecV1, "protocols" | "schemas" | "checks"> {
  const [first, ...rest] = roles;
  const governor = role(first, { view: "all" });
  const governedBy = defineClass("fragment", { authorized: [governor] });
  const spec: unknown = compile(
    installation({
      name: "fragment",
      root,
      protocols,
      roles: [governor, ...rest.map((name) => role(name, { view: "all" }))],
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

// fields() uses engine() to exclude fields from openData. These fields have no engine
// policy in the existing spec. Keep their admission and parent-effect behavior.
export function withoutStoragePolicies(
  protocol: TelarSpecV1["protocols"][string],
  storage: readonly { readonly name: string }[],
): TelarSpecV1["protocols"][string] {
  const engineManagedFields = { ...protocol.engineManagedFields };
  for (const field of storage) delete engineManagedFields[field.name];
  return { ...protocol, engineManagedFields };
}
