# Panels describe and clients render

2026-11-27 · [telar-proto#29](https://github.com/aitoroses/telar-proto/issues/29), decisions 17, 51, 54, 55 and 56.

On 2026-11-27 the User (Aitor) chose this shape for everything a client shows:

- **A view is data** (decision 17): a query plus a chart kind, kept in a file.
- **Panels are plugins** (decision 51). A custom panel is an Effect JS plugin on the same API that guild's own panels use.
- **A panel describes and a client renders** (decision 54). Panels are TSX written against a JSX runtime of our own (decision 54 does not say which repo holds it; the spec puts the panel contract and its pieces in telar's std), with a closed vocabulary of pieces and no DOM. They emit a serializable tree, validated by each piece's Effect Schema. Clients render the tree with React, through a typed registry from piece to component: `ui-react` (shadcn) for the web and bb, `ui-ink` for the terminal.
- **The renderer is hackable:** themes, a per-client override of any piece, and new pieces from plugins that bring their schema, a component per client, and a fallback built from basic pieces.
- **Panels run in the installation** (decision 55): in the QuickJS sandbox, read-only, with the seat's view, never in the client. Updates go out as tree patches when the fact kinds a panel declares arrive. Nobody polls.
- **Actions are answers** (decision 56). From a panel you can only pay a debt or open a case. Forms are generated from the answer's schema. Everything is TypeScript, typed end to end from the query row to the panel, the piece, the renderer and the answer.

Because panels run where the data is and emit a closed tree, any client can render them safely, and none can bypass the protocol.

## Status

Accepted
