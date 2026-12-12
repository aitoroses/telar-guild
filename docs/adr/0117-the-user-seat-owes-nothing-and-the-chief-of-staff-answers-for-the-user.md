# The User seat owes nothing and the chief of staff answers for the User

2026-12-12 · telar-guild#188; uses telar v6.16.0 evidence-gated delegation (telar#553).

People should not have to drive telar. The `user` role remains in the installation specification (`view: "all"`, `{ by: "all" }`, `manual: true`) as the owner of the four reserved classes and so existing trails replay cleanly, but the `user` seat holds zero debts across every protocol state, bound limit, judgment ladder rung, and ack-bearing message.

- **Direct authority for non-reserved decisions.** `decide-as-user` authorizes `["chief-of-staff", "user"]` directly, deleting away-only delegation (`delegatedWhenAway` and `defineDelegatedClass`, [ADR 0067](0067-a-change-deletes-what-it-replaces-and-a-second-way-is-a-defect.md)). The chief of staff decides non-reserved questions without toggling user availability.
- **Evidence-gated delegation for reserved classes.** `money`, `credentials`, `people`, and `irreversible` remain authorized only for `user` (still forbidding `delegatedWhenAway`) and declare `delegatedWithEvidence: [{ role: chiefOfStaff, for: user, field: "decisions/*/evidence", kinds: ["user-message"] }]`. The chief of staff records a reserved decision on behalf of `user` only when `decisions/*/evidence` includes a `user-message` typed ref; telar refuses admission with `MISSING_AUTHORIZATION_EVIDENCE` otherwise and records User attribution and the message link on the trail when admitted.
- **Ask-brief delivery, answers, and acks belong to `chief-of-staff`.** `brief-clear` emits `ask-brief` to `chief-of-staff`, and `user-answers` (`UserReply`), `resolve-pending-decision` (`ResolveDecision`), `decide-*`, `delegate`, `begin-close`, and `reopen-close` are answered by `chief-of-staff`. The chief brings reserved asks to the User in conversation, records the User's answer with the User's message ref, and pays every `ask-brief` read ack itself — including when the ask was already decided elsewhere. The send hook (`evaluateGuildSendPolicy`) requires the `brief-clear` step origin for any `ask-brief` (to `chief-of-staff` or `user`) and any direct message to `user`.
- **Zero user debts across every protocol and ladder.** `outcome` escalation resolution and `withdraw`, `CloseDespiteRegression`, `delegation` attention/close, `area` open/close and `topics` `onLimit`, and the top rung of the `design-size` and `seen` judgment ladders (`{ role: chiefOfStaff, label: "chief" }`) all move off `user` to `chief-of-staff`.
- **Compile-time enforcement.** `guildInstallation` runs `checkNoUserDebts(spec, GUILD_TURNS)` and fails compilation if any non-optional answer step names `user`, any bound sets `onLimit: "user"`, any step emits an ack-bearing message to `user`, any ack miss handler opens a case for `user`, or any declared turn names `user`.

## Why

Leaving debts, read acknowledgements, or ladder rungs on the `user` seat forced a person to run telar commands and stranded acks on asks already decided elsewhere. Routing asks and answers through `chief-of-staff` while enforcing `user-message` evidence on reserved classes keeps human interaction in conversation and keeps reserved-class governance auditable on the trail.

## Consequences

- Fresh guild installations never open a debt on the `user` seat in any protocol state, bound limit, judgment rung, or message ack.
- Existing trails replay cleanly: `user` stays in `GUILD_ROLES`, `GUILD_ROLE_BINDINGS`, and `DEFAULT_GUILD_SEATING`, and no new required fields are added to existing protocols.
- Amends [ADR 0008](0008-the-user-talks-to-guild-through-conversations-with-the-chief-of-staff.md) (conversation debts and `ask-brief` delivery belong to `chief-of-staff`) and [ADR 0019](0019-ladders-start-conservative-and-calibrate-on-guilds-own-corrections.md) (ladder top rung is `chief-of-staff`, never `user`).

## Status

Accepted
