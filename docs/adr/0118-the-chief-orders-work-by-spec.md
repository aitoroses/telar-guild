# The chief orders work by spec

## Status

Accepted

Extends ADRs 0109, 0115 and 0117.

## Decision

The chief answers OrderPart on a conversation to open an outcome linked to a repository-qualified spec issue. Split parts copy the reference. Orders without a reference and older outcomes keep an empty reference. The upcaster never guesses a link from prose.

The chief answers Prioritize on the root conversation to move a spec or individual outcome first, place it before a ranked target or clear a position. The reason is part of the answer. The engine applies that order when capacity becomes available. The lead continues to give Go as soon as the outcome is ready.

A case position overrides its spec until cleared or expired. Shipping a part leaves the spec position in place for later and reopened parts. The chief clears it when the whole spec ships, or supplies a deadline when setting it.
