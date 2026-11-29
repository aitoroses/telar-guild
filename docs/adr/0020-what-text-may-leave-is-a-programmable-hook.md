# What text may leave is a programmable hook

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decision 26.

On 2026-11-27 the User (Aitor) chose that what text may be sent to a seat is programmable, with no built-in limits: a hook in the configuration runs before any seat is sent text. Each project's data policy is enforced there, before sending.

guild ships no fixed rule about which projects' data may reach which seat. Data policies differ by team and project, so they belong to the configuration. [ADR 0058](0058-the-team-send-hook-owns-send-policy.md) records the default policy.

## Status

Accepted
