explore_depth := "2"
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
    node lint/check-file-size.ts
    node lint/check-test-time.ts --check
    bash scripts/check-pin-workflow-guard.sh
    pnpm exec oxlint --type-aware --deny-warnings
    bash "$(node --input-type=module -e 'import { resolvePinnedTelarCheckout } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarCheckout().checkoutDir);')/scripts/ci-lint.sh" .github/workflows

typecheck:
    pnpm exec tsrs --noEmit

test *args:
    bash scripts/test.sh {{ args }}

[private]
test-ci suite *args:
    #!/usr/bin/env bash
    set -euo pipefail
    if [ '{{ suite }}' = 'explore' ]; then
        bash scripts/explore.sh {{ explore_depth }}
    elif [ '{{ suite }}' = 'scenarios' ]; then
        bash scripts/build-installation.sh --check
        bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);')
        cd installation && "$bin" test
    elif [ '{{ suite }}' = 'verify-guide' ]; then
        bash scripts/build-installation.sh --check
        bin=$(node --input-type=module -e 'import { resolvePinnedTelarBin } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarBin().binPath);')
        mkdir -p dist
        "$bin" build installation/installation.mjs installation/installation.d.mts --out dist
        cp installation/installation.mjs installation/installation.d.mts dist/
        bash scripts/verify-guide.sh --telar "$bin" --installation "$PWD/dist/installation.mjs" --repo "aitoroses/telar-guild"
    else
        pnpm exec vitest run --project '{{ suite }}' {{ args }}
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
