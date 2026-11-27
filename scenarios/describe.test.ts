// `op spec` reads the installation as who does what, from the spec itself.
import { describe as group, expect, it } from "vitest";
import { describe } from "telar-proto/op/describe.ts";
import first from "../spec/first.ts";

group("op spec", () => {
  it("names the kinds of work, who answers for each, and who decides each question", () => {
    const text = describe(first);
    expect(text).toContain("order\n    opened by the desk, with op order (inside a lane)");
    expect(text).toContain(
      "lead (seat on claude.personal2.sonnet, reads /Users/aitoroses/code/personal/guild): leads each lane",
    );
    expect(text).toContain("«the order», asked by the lead: the user decides");
  });
});
