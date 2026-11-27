// operator's classes: who must authorize each kind of action. op enforces them; operator names them.
import { defineClass, verdict } from "telar-proto/core/protocol";
import { user } from "./roles.ts";

const userSaysYes = verdict(user, "yes");

export const write = defineClass("write");
export const people = defineClass("people", { requires: [userSaysYes] });
export const money = defineClass("money", { requires: [userSaysYes] });
export const credentials = defineClass("credentials", { requires: [userSaysYes] });
export const irreversible = defineClass("irreversible", {
  requires: [userSaysYes],
  admitsImpossible: true,
});
export const specChange = defineClass("spec-change", { requires: [userSaysYes] });
