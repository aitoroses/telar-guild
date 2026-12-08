explore_depth := "3"
export NODE_COMPILE_CACHE := justfile_directory() / "node_modules/.cache/node-compile"

check: fmt-check lint typecheck test hygiene

fmt:
    pnpm exec oxfmt .

fmt-check:
    pnpm exec oxfmt --check .

lint:
    bash scripts/build-measures-doc.sh --check
    bash scripts/build-config-doc.sh --check
    bash scripts/build-runners-doc.sh --check
    node lint/check-docs.ts --check
    node lint/check-upcasters.ts --check
    pnpm exec oxlint --type-aware --deny-warnings
    bash "$(node --input-type=module -e 'import { resolvePinnedTelarCheckout } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarCheckout().checkoutDir);')/scripts/ci-lint.sh" .github/workflows

typecheck:
    pnpm exec tsrs --noEmit

test: (test-ci "modules") (test-ci "repo") (test-ci "scenarios") (test-ci "explore")

[private]
test-ci suite:
    if [ '{{ suite }}' = 'explore' ]; then \
        bash scripts/explore.sh {{ explore_depth }}; \
    elif [ '{{ suite }}' = 'scenarios' ]; then \
        bash scripts/build-installation.sh --check && \
        bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);') && \
        if [ -f ../.telar-seat.env ]; then . ../.telar-seat.env && cd installation && nice -n "${TELAR_NICE:-10}" "$bin" test; else cd installation && "$bin" test; fi; \
    else \
        if [ -f ../.telar-seat.env ]; then . ../.telar-seat.env && nice -n "${TELAR_NICE:-10}" pnpm exec vitest run --project '{{ suite }}'; else pnpm exec vitest run --project '{{ suite }}'; fi; \
    fi

watch:
    pnpm exec vitest --watch

hygiene:
    bash scripts/check-thin.sh
    bash scripts/check-just-recipes.sh
    bash scripts/check-adr-status.sh
    scripts/check-personal.sh
    typos
    taplo check
    actionlint
    zizmor .github/workflows
