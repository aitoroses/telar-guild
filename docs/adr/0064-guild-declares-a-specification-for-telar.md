# Guild declares a specification for telar

User, 2026-11-29 · conformance order and C1.

Guild ships an installation specification. Telar is the only CLI and runtime. Guild's configuration code runs in telar's embedded QuickJS with Effect. Telar owns the installation loader and transport, including the option to use stdio. [telar#120](https://github.com/aitoroses/telar/issues/120) tracks that work.

A team writes only `telar.json` and its own configuration. The team can use guild without access to either source repository. The G1 #3 integration check is the CI of `telar-guild-config`. That CI runs only telar commands against guild's published pack and a fake world.

The existing stdio launcher and pilot host are transition code. [telar#126](https://github.com/aitoroses/telar/issues/126) tracks the replacement host.

## Status

Accepted
