# Bind directed investigations to evidence

2026-12-22. Refs #202 and #206. Extends [ADR 0145](0145-automate-investigations-with-a-bounded-runner.md).

## Decision

A question about a deployed command reached Garden with an unrelated documentation change. Retro received a case that its seat could not see. Both attempts required another message to the chief.

Keep the existing window requests. For targeted questions the chief can pair a closed outcome with a question or a measured repository revision with source locations. The worker checks scope against the case, reads bounded excerpts at that revision and treats repository text as evidence. The analyst cannot choose a different revision or execute code.

## Consequences

The chief must identify the relevant delivery or measure the command and locate its implementation. A blind spot stays visible. A failed worker report requires the chief to cancel the investigation with a reason. This preserves the record and leaves the underlying objective open. A replacement needs new evidence. The protocol enforces who can cancel. The chief's instructions limit replacements to one.

These requests use the same approval policy and runner operations as ordinary investigations. A source challenge retains the user approval requirement for a challenge. Deploy an excerpt-capable worker before asking for source evidence.

## Status

Accepted
