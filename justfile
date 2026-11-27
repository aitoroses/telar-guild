check: fmt-check lint typecheck test scenarios stories hygiene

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

scenarios:
    node scripts/run-scenarios.ts --report .telar/run-report.json

stories:
    node scripts/check-stories.ts --report .telar/run-report.json

watch:
    pnpm exec vitest --watch

hygiene:
    typos
    taplo check
    actionlint
    zizmor .github/workflows
