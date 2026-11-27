// The installation: operator, described in op.
import { installation } from "telar-proto/core/protocol";
import { specChange } from "./classes.ts";
import { delivery, lane, plan, reading } from "./protocols.ts";
import { architect, builder, lead, reviewer, user, verifier } from "./roles.ts";

export default installation({
  name: "operator",
  governedBy: specChange,
  roles: [user, lead, architect, builder, verifier, reviewer],
  root: lane,
  protocols: [lane, plan, delivery, reading],
});
