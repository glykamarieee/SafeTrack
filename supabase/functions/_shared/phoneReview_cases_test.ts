import { assertEquals } from "jsr:@std/assert@1";
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

import { needsReview, reviewPhoneLocations } from "./phoneReview.ts";

/*
 * Unit testing after the panel revisions (2026-12-05), AI-Based Anomaly Detection
 * and Geofencing Module, Review Phone-Only Children (CASE-409, CASE-410).
 * The real reviewPhoneLocations is run with a stand-in database; the review
 * function records which locations were sent to the AI.
 */
const RESULTS = new URL("../../../__tests__/results/geofencing.json", import.meta.url);
function recordActual(caseId: string, actual: string) {
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(Deno.readTextFileSync(RESULTS)); } catch { /* first result */ }
  const now = new Date();
  data[caseId] = { actual, date: `${String(now.getMonth() + 1).padStart(2, "0")}/${String(now.getDate()).padStart(2, "0")}/${now.getFullYear()}` };
  Deno.writeTextFileSync(RESULTS, JSON.stringify(data, null, 2));
}

/** A child phone whose newest mobile location is `latestAt`; it was last reviewed at `reviewedAt`. */
function fakeDb(latestAt: string, reviewedAt: string | null) {
  const updates: Record<string, unknown>[] = [];
  const from = (table: string) => {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "not", "order", "limit"]) b[m] = () => b;
    b.update = (row: Record<string, unknown>) => { updates.push(row); return b; };
    b.maybeSingle = () => Promise.resolve({ data: { id: "loc-9", recorded_at: latestAt }, error: null });
    b.then = (ok: (v: unknown) => unknown) =>
      ok({ data: table === "child_mobile_devices" ? [{ id: "phone-1", child_id: "child-phone-only", last_ai_review_at: reviewedAt }] : [], error: null });
    return b;
  };
  return { client: { from } as unknown as SupabaseClient, updates };
}

Deno.test("CASE-409: A child tracked only by the child phone sends a new location", async () => {
  const { client, updates } = fakeDb("2026-12-05T08:00:00Z", "2026-12-05T07:55:00Z");
  const reviewed: string[] = [];
  const count = await reviewPhoneLocations(client, ({ childId, locationLogId }) => {
    reviewed.push(`${childId}/${locationLogId}`);
    return Promise.resolve();
  });
  assertEquals(count, 1);
  assertEquals(reviewed, ["child-phone-only/loc-9"]);
  assertEquals(updates.length, 1);
  recordActual("CASE-409", "The newest child-phone location (loc-9) of the phone-only child was sent to the AI review and the phone was marked as reviewed.");
});

Deno.test("CASE-410: The child phone's newest location was already reviewed", async () => {
  const { client, updates } = fakeDb("2026-12-05T08:00:00Z", "2026-12-05T08:01:00Z");
  let calls = 0;
  const count = await reviewPhoneLocations(client, () => { calls += 1; return Promise.resolve(); });
  assertEquals(count, 0);
  assertEquals(calls, 0);
  assertEquals(updates.length, 0);
  assertEquals(needsReview(null, null), false);
  recordActual("CASE-410", "The location was not reviewed again (no AI call, nothing updated).");
});
