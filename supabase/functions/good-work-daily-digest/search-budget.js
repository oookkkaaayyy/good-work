export const DAILY_SEARCH_QUERY_BUDGET = 24;
export const MAX_DAILY_SEARCHES_PER_PROFILE = 4;

export function dailySearchLimit(enabledProfileCount) {
  const count = Math.max(1, Math.floor(Number(enabledProfileCount) || 0));
  return Math.max(0, Math.min(
    MAX_DAILY_SEARCHES_PER_PROFILE,
    Math.floor(DAILY_SEARCH_QUERY_BUDGET / count),
  ));
}
