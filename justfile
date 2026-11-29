export NODE_COMPILE_CACHE := justfile_directory() / "node_modules/.cache/node-compile"

check: thin fmt-check lint typecheck test scenarios stories hygiene

thin:
    bash scripts/check-thin.sh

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

test-ci project:
    pnpm exec vitest run --project '{{ project }}'

scenarios:
    node scripts/run-scenarios.ts --report .telar/run-report.json

stories:
    node scripts/check-stories.ts --require-milestone B

watch:
    pnpm exec vitest --watch

adr-status:
    bash scripts/check-adr-status.sh

hygiene: adr-status
    typos
    taplo check
    actionlint
    zizmor .github/workflows
