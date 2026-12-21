# Automate investigations with a bounded runner

2026-12-21. Refs #202 and #206. Amends [ADR 0123](0123-garden-tests-proposals-in-isolation.md) and [ADR 0144](0144-count-deliveries-for-retro-and-garden.md).

## Decision

Use Telar's existing runner and answer relay. Keep `retro` and `gardener` manual unless the team explicitly assigns the investigation runner. A normal project runtime has more authority than these roles need.

The chief opens one due investigation during a normal turn after delivery duties. The runner binds the request to its installation, seat, case and role. A trusted host worker selects evidence, asks a tool-free analyst for a finding, and can request one isolated interview for Retro. Only Telar resolves and continues the participant's session. A refusal leaves a gap in the report.

Garden reads the recorded revision. Static measurements can justify a proposal to run an experiment. A claim about a test result requires evidence of the actual test. Experiments requiring code execution still use the manual procedure in ADR 0123.

## Consequences

The host can process other seats while the worker runs. A repeated wake for the same reference does not start a second analysis. The model cannot select an answer tag or destination. The runner returns at most one proposal for triage and leaves approval, delivery and assessment with their existing owners. A failed worker cannot claim a clean result.

The host supplies the trusted worker and obtains project permission. Keep the launcher and login in the installation. Keep provider history, account names and machine paths out of shared configuration examples and case reports.

## Status

Accepted
