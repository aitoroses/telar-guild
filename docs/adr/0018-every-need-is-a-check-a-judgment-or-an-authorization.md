# Every need is a check, a judgment or an authorization, and Jev is a seat

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 23, 24, 25 and 28.

On 2026-11-27 the User (Aitor) chose that every need of a step in guild is one of three kinds (decision 23):

- a **check**: a program reads the world;
- a **judgment**: a closed question answered by a ladder of seats;
- an **authorization**: a class.

Which program or seat pays each need is configuration. The core's side of this is [telar ADR 0011](https://github.com/aitoroses/telar/blob/main/docs/adr/0011-the-core-knows-three-kinds-of-need.md).

**Jev is a seat on a ladder, not a role** (decision 24). `judgment` and `ladder` are generic and live in telar's std. The Jev plugin lives in guild's world, and the core does not know Jev.

**Questions are versioned templates** (decision 25), with a one-line description for each option. Calibration is measured against later overrides by a higher seat or the User. An alert fires when accuracy at the threshold drops, and each question's threshold is tuned with data.

**Judgment is programmable** (decision 28). What is fixed is the closed answer, and that every answer is a fact. The question, its seats and the policy between seats are code. The threshold ladder is only std's default; majority, agreement and cost-aware ladders are plugins.

Rules become types, checks and judgments instead of prose. A rule written in prose drifts; a judgment is versioned and its accuracy is measured.

## Status

Accepted
