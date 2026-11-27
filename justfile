check: fmt-check lint typecheck test hygiene

fmt:
    pnpm exec oxfmt .

fmt-check:
    pnpm exec oxfmt --check .

lint:
    pnpm exec oxlint --type-aware --deny-warnings

typecheck:
    pnpm exec tsrs --noEmit

typecheck-fallback:
    pnpm exec tsc --noEmit

test:
    pnpm exec vitest run

watch:
    pnpm exec vitest --watch

hygiene:
    typos
    taplo check
    actionlint
    zizmor .github/workflows
