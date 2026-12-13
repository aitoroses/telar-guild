import { guild } from "./installation.mjs";

const manual = { manual: true } as const;

export default guild.config({
  name: "guild",
  seating: {
    roles: {
      "chief-of-staff": manual,
      lead: manual,
      architect: manual,
      builder: manual,
      verifier: manual,
      reviewer: manual,
    },
  },
});
