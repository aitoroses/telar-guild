export NODE_COMPILE_CACHE := justfile_directory() / "node_modules/.cache/node-compile"

check: fmt-check lint typecheck test hygiene

fmt:
    pnpm exec oxfmt .

fmt-check:
    pnpm exec oxfmt --check .

lint:
    pnpm exec oxlint --type-aware --deny-warnings

typecheck:
    pnpm exec tsrs --noEmit

test:
    pnpm exec vitest run
    node scripts/run-scenarios.ts --report .telar/run-report.json --require-milestone B

[private]
test-ci suite:
    if [ '{{ suite }}' = 'scenarios' ]; then node scripts/run-scenarios.ts --report .telar/run-report.json --require-milestone B; else pnpm exec vitest run --project '{{ suite }}'; fi

watch:
    pnpm exec vitest --watch

hygiene:
    bash scripts/check-thin.sh
    bash scripts/check-just-recipes.sh
    bash scripts/check-adr-status.sh
    typos
    taplo check
    actionlint
    zizmor .github/workflows
