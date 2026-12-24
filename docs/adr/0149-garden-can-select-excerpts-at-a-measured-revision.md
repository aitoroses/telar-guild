# Garden can select excerpts at a measured revision

2026-12-24. Refs #206. Amends [ADR 0147](0147-bind-directed-investigations-to-evidence.md).

## Decision

The chief spent most of the cost of three directed investigations preparing and reviewing evidence. Choosing every excerpt also constrained which explanations Garden could test. A worker can now let Garden locate relevant code itself.

The chief fixes the project, repository, measured commit and question. A nonempty file list limits the worker to those locations. An explicit empty list requests selection from a catalog. The installation must permit this and apply its file policy before sending any preview. Keep the catalog within 120 entries and 24,000 UTF-16 code units of JSON.

The analyst selects one to five distinct entry numbers. The worker resolves them in the original catalog and checks each excerpt on the same commit. It records inspected locations in the summary. Count selection and reporting together. An absent catalog, empty selection or invalid choice leaves a visible evidence gap.

## Consequences

This costs an extra model call and can miss code outside the index. Compare the total cost through closure and check the evidence before ordering work. The analyst still has no repository tools, execution privileges or approval authority. Automatic delivery windows and Retro keep their existing evidence rules.

## Status

Accepted
