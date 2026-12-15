import type { AnyObserver } from "telar/spec";
import {
  commandObserver,
  githubChecksObserver,
  githubPullObserver,
  httpStatusObserver,
  instanceCaseObserver,
} from "telar/std";
import {
  githubMergedObserver,
  githubPrProdSizeObserver,
  githubReleaseContainsObserver,
} from "../modules/world/index.ts";

/**
 * Every observer registered by the guild installation. `githubPullObserver` remains registered
 * alongside `githubMergedObserver` so older trails that pinned `telar.std/observe/github-pull/1`
 * keep observing without interruption.
 */
export const GUILD_REGISTERED_OBSERVERS: readonly AnyObserver[] = [
  commandObserver,
  githubChecksObserver,
  githubMergedObserver,
  githubPrProdSizeObserver,
  githubPullObserver,
  githubReleaseContainsObserver,
  httpStatusObserver,
  instanceCaseObserver,
];
