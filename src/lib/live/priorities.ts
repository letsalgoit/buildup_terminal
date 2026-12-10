/**
 * Mirrors backend/app/engine/subscriptions.py's own constants exactly - kept in sync manually
 * since the two sides can't share a literal source of truth across the Python/TypeScript
 * boundary. Lower number = higher priority = admitted first when the server's
 * WindowSubscriptionManager has contended headroom under the 1,400 ceiling. Priority only ever
 * decides admission order among brand-new instruments; it never authorizes evicting an
 * already-active subscription (see backend/app/engine/subscriptions.py's own docstring).
 */
export const PRIORITY_MARKET_WATCH = 1;
export const PRIORITY_FUTURES = 2;
export const PRIORITY_OPTION_CHAIN = 3;
export const PRIORITY_OTHER = 4;

export type SubscriptionPriority =
  | typeof PRIORITY_MARKET_WATCH
  | typeof PRIORITY_FUTURES
  | typeof PRIORITY_OPTION_CHAIN
  | typeof PRIORITY_OTHER;
