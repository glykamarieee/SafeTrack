import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

/*
 * AI review of children tracked by the child phone (panel comment, 2026-12-05).
 * The scheduled scan used to review only smartwatch locations, so a child with
 * only a child phone was never checked for unusual movement. Each linked child
 * phone's newest mobile location is now reviewed once, like the watch's, and
 * child_mobile_devices.last_ai_review_at remembers the review
 * (migration 20261205_escalation_followup_call_log.sql).
 */

/** A location needs a review when it is newer than the last review. */
export function needsReview(lastLocationAt: string | null | undefined, lastReviewAt: string | null | undefined): boolean {
  if (!lastLocationAt) return false;
  if (!lastReviewAt) return true;
  return new Date(lastLocationAt).getTime() > new Date(lastReviewAt).getTime();
}

type Review = (args: { supabase: SupabaseClient; childId: string; locationLogId: string }) => Promise<unknown>;

/** Reviews the newest mobile location of every linked child phone. Returns how many were reviewed. */
export async function reviewPhoneLocations(supabase: SupabaseClient, review: Review): Promise<number> {
  const { data: phones, error } = await supabase
    .from("child_mobile_devices")
    .select("id, child_id, last_ai_review_at")
    .eq("is_active", true)
    .not("device_token_hash", "is", null);
  if (error) throw error;

  let reviewed = 0;
  for (const phone of phones ?? []) {
    try {
      const { data: latest } = await supabase
        .from("location_logs")
        .select("id, recorded_at")
        .eq("child_id", phone.child_id)
        .eq("source", "mobile")
        .order("recorded_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (!latest || !needsReview(latest.recorded_at, phone.last_ai_review_at)) continue;
      await review({ supabase, childId: phone.child_id, locationLogId: latest.id });
      reviewed += 1;
      await supabase
        .from("child_mobile_devices")
        .update({ last_ai_review_at: new Date().toISOString() })
        .eq("id", phone.id);
    } catch (reviewError) {
      console.error("[scheduled-safety-scan] phone AI review failed", reviewError);
    }
  }
  return reviewed;
}
