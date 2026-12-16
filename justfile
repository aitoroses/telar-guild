explore_depth := "2"
export NODE_COMPILE_CACHE := justfile_directory() / "node_modules/.cache/node-compile"

check:
    node scripts/check.ts --local fmt-check lint typecheck test hygiene

fmt:
    pnpm exec oxfmt .

fmt-check:
    pnpm exec oxfmt --check .

lint:
    #!/usr/bin/env bash
    set -euo pipefail
    telar_src="$(node --input-type=module -e 'import { resolvePinnedTelarCheckout } from "./modules/primitives/index.ts"; process.stdout.write(resolvePinnedTelarCheckout().checkoutDir);')"
    source scripts/parallel.sh
    run_bg "measures-doc" bash scripts/build-measures-doc.sh --check
    run_bg "config-doc" bash scripts/build-config-doc.sh --check
    run_bg "runners-doc" bash scripts/build-runners-doc.sh --check
    run_bg "check-docs" node lint/check-docs.ts --check
    run_bg "check-gates" node lint/check-gates.ts --check
    run_bg "check-upcasters" node lint/check-upcasters.ts --check
    run_bg "check-file-size" node lint/check-file-size.ts
    run_bg "check-arch" node lint/check-arch.ts
    run_bg "check-test-time" node lint/check-test-time.ts --check
    run_bg "check-pin-workflow-guard" bash scripts/check-pin-workflow-guard.sh
    run_bg "check-release-merge" bash scripts/check-release-merge.sh
    run_bg "oxlint" pnpm exec oxlint --type-aware --deny-warnings
    run_bg "ci-lint" bash "$telar_src/scripts/ci-lint.sh" .github/workflows
    run_bg "release-cut-test" bash scripts/check-release-cut.sh "$telar_src"
    wait_all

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
    #!/usr/bin/env bash
    set -euo pipefail
    source scripts/parallel.sh
    run_bg "check-thin" bash scripts/check-thin.sh
    run_bg "check-just-recipes" bash scripts/check-just-recipes.sh
    run_bg "check-adr-status" bash scripts/check-adr-status.sh
    run_bg "check-personal" scripts/check-personal.sh
    run_bg "release-proof-reuse" bash scripts/check-release-cut-test.sh
    run_bg "check-feedback" node --test scripts/check.test.ts
    run_bg "typos" typos
    run_bg "taplo" taplo check
    run_bg "actionlint" actionlint
    run_bg "zizmor" zizmor .github/workflows
    wait_all
