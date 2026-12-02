export interface RouteScopeLike {
  readonly area?: string | undefined;
  readonly project?: string | undefined;
  readonly topicKind?: string | undefined;
  readonly role?: string | undefined;
}

export interface RouteContext {
  readonly area?: string | undefined;
  readonly project?: string | undefined;
  readonly topicKind?: string | undefined;
  readonly role?: string | undefined;
}

export interface RoutingRuleLike<R extends RouteScopeLike = RouteScopeLike> {
  readonly match: R;
}

/** Deterministic specificity weight: project (+8) > area (+4) > topicKind (+2) > role (+1). */
export function routeSpecificity(match: RouteScopeLike): number {
  let score = 0;
  if (match.project !== undefined) score += 8;
  if (match.area !== undefined) score += 4;
  if (match.topicKind !== undefined) score += 2;
  if (match.role !== undefined) score += 1;
  return score;
}

export function routeScopeMatches(match: RouteScopeLike, context: RouteContext): boolean {
  if (match.project !== undefined && match.project !== context.project) return false;
  if (match.area !== undefined && match.area !== context.area) return false;
  if (match.topicKind !== undefined && match.topicKind !== context.topicKind) return false;
  if (match.role !== undefined && match.role !== context.role) return false;
  return true;
}

export function resolveRoutingRule<Rule extends RoutingRuleLike>(
  routing: readonly Rule[] | undefined,
  context: RouteContext,
): Rule | undefined {
  if (routing === undefined || routing.length === 0) return undefined;
  let best: Rule | undefined;
  let bestScore = -1;
  for (const rule of routing) {
    if (!routeScopeMatches(rule.match, context)) continue;
    const score = routeSpecificity(rule.match);
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}
