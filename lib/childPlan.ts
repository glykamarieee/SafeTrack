
import { showAlert } from "./platformAlert";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Nav = { push: (href: any) => void };

/**
 * Free plan: up to two (2) child profiles per guardian (requirement "Multiple
 * Child Profile Management with Individual Child Monitoring", 2026-12-03).
 * The database enforces the same limit (migration
 * 20261203b_free_plan_two_children.sql, HINT child_limit).
 */
export const FREE_CHILD_LIMIT = 2;

export function canAddChild(childCount: number) {
  return childCount < FREE_CHILD_LIMIT;
}

/** The subscription notice shown when the free plan's child limit is reached. */
export function showChildLimitNotice(router: Nav) {
  showAlert(
    "Child limit reached",
    `The free plan supports up to ${FREE_CHILD_LIMIT} child profiles. Upgrade your plan to monitor more children.`,
    [
      { text: "Not now", style: "cancel" },
      { text: "View plans", onPress: () => router.push("/(app)/plans") },
    ],
  );
}

/** "Add child" from Home, Location or Profile: opens registration, or the notice at the limit. */
export function openAddChild(router: Nav, childCount: number) {
  if (!canAddChild(childCount)) {
    showChildLimitNotice(router);
    return;
  }
  router.push({ pathname: "/(auth)/child-registration", params: { add: "1" } });
}

/** True for the database's child_limit refusal. */
export function isChildLimitError(error: unknown) {
  const message = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error ?? "");
  return /child profiles|child_limit/i.test(message);
}
