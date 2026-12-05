import { it } from "vitest";
it("sleeps 60%", async () => {
  await new Promise((r) => setTimeout(r, 7200));
});
