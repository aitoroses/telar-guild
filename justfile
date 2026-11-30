export NODE_COMPILE_CACHE := justfile_directory() / "node_modules/.cache/node-compile"

check: fmt-check lint typecheck test hygiene

fmt:
    pnpm exec oxfmt .

fmt-check:
    pnpm exec oxfmt --check .

lint:
    bash scripts/sync-telar-sdk.sh
    bash scripts/build-measures-doc.sh --check
    bash scripts/build-config-doc.sh --check
    bash scripts/build-runners-doc.sh --check
    pnpm exec oxlint --type-aware --deny-warnings
    bash "$(node --input-type=module -e 'import { resolvePinnedTelarCheckout } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarCheckout().checkoutDir);')/scripts/ci-lint.sh" .github/workflows

typecheck:
    bash scripts/sync-telar-sdk.sh
    pnpm exec tsrs --noEmit

test: (test-ci "modules") (test-ci "repo") (test-ci "scenarios")

[private]
test-ci suite:
    bash scripts/sync-telar-sdk.sh
    if [ '{{ suite }}' = 'scenarios' ]; then bash scripts/build-installation.sh --check && bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);') && cd installation && "$bin" test; else pnpm exec vitest run --project '{{ suite }}'; fi

watch:
    pnpm exec vitest --watch

hygiene:
    bash scripts/check-thin.sh
    bash scripts/check-just-recipes.sh
    bash scripts/check-adr-status.sh
    bash scripts/check-readme-links.sh
    scripts/check-personal.sh
    typos
    taplo check
    actionlint
    zizmor .github/workflows
