import type { SupabaseClient } from "npm:@supabase/supabase-js@2";

// Must match geofence_events_event_type_check.
const ANOMALY_EVENT_TYPE = "possible_anomaly";

const LOCATION_COLUMNS = "latitude, longitude, accuracy_meters, source, recorded_at";

type SafeZone = {
  name?: unknown;
  latitude: unknown;
  longitude: unknown;
  radius_meters: unknown;
};

function metersBetween(
  latitude1: number,
  longitude1: number,
  latitude2: number,
  longitude2: number,
) {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDifference = toRadians(latitude2 - latitude1);
  const longitudeDifference = toRadians(longitude2 - longitude1);
  const a = Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(toRadians(latitude1)) * Math.cos(toRadians(latitude2)) *
      Math.sin(longitudeDifference / 2) ** 2;

  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

/**
 * Oldest first, at most one point per HISTORY_SPACING_MS. The model was
 * trained on points a few minutes apart; 10-second points would make GPS
 * jitter look like sudden speed and distance changes.
 */
export const HISTORY_SPACING_MS = 3 * 60 * 1000;

export function thinHistory<T extends { recorded_at: string }>(rows: T[], spacingMs = HISTORY_SPACING_MS): T[] {
  const sorted = [...rows].sort((a, b) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime());
  const kept: T[] = [];
  let last = -Infinity;
  for (const row of sorted) {
    const time = new Date(row.recorded_at).getTime();
    if (!Number.isFinite(time) || time - last < spacingMs) continue;
    kept.push(row);
    last = time;
  }
  return kept;
}

export function isInsideSafeZone(
  latitude: number,
  longitude: number,
  zones: SafeZone[],
) {
  return zones.some((zone) =>
    metersBetween(
      latitude,
      longitude,
      Number(zone.latitude),
      Number(zone.longitude),
    ) <= Number(zone.radius_meters)
  );
}

/** The zone the point is in (the smallest one when zones overlap), or null. */
export function safeZoneAt(latitude: number, longitude: number, zones: SafeZone[]): SafeZone | null {
  const inside = zones.filter((zone) =>
    metersBetween(latitude, longitude, Number(zone.latitude), Number(zone.longitude)) <= Number(zone.radius_meters)
  );
  inside.sort((a, b) => Number(a.radius_meters) - Number(b.radius_meters));
  return inside[0] ?? null;
}

/**
 * Inside a safe zone (panel comment, 2026-12-03) the AI still reviews the
 * point, but a notice needs a strong reason: travelling fast, a big jump or an
 * unusual hour. "Low location accuracy" or "long gap" alone is normal indoors
 * (Wi-Fi fixes, a watch charging at home), so it raises nothing there.
 */
export const INSIDE_ZONE_REASONS = [
  "unusually high travel speed",
  "large distance from the previous location",
  "activity at an unusual hour",
];

export function insideZoneNotice(reasons: unknown): string[] {
  const list = Array.isArray(reasons) ? reasons.map(String) : [];
  return list.filter((reason) => INSIDE_ZONE_REASONS.includes(reason));
}

export async function reviewAnomaly(args: {
  supabase: SupabaseClient;
  childId: string;
  locationLogId: string;
}) {
  const aiEnabled = (Deno.env.get("AI_ENABLED") ?? "false").toLowerCase() === "true";
  const aiUrl = Deno.env.get("AI_SERVICE_URL");
  const aiKey = Deno.env.get("AI_SERVICE_KEY");

  if (!aiEnabled || !aiUrl) return;

  if (!aiKey) {
    console.error("AI_SERVICE_KEY is not set; skipping AI review");
    return;
  }

  const { supabase, childId, locationLogId } = args;

  // Score the stored row, and only if it belongs to this child.
  const { data: current, error: currentError } = await supabase
    .from("location_logs")
    .select(`child_id, ${LOCATION_COLUMNS}`)
    .eq("id", locationLogId)
    .maybeSingle();

  if (currentError) {
    console.error("AI current location query failed", currentError);
    return;
  }

  if (!current || current.child_id !== childId) return;

  const latitude = Number(current.latitude);
  const longitude = Number(current.longitude);
  const recordedAt = current.recorded_at as string;

  // Inside one of the child's own safe zones the review still runs (panel
  // comment, 2026-12-03: "detect unusual movement even within a safe zone"),
  // with a stricter rule for raising a notice (insideZoneNotice). If the zones
  // can't be read, the point is treated as outside: a missed notice is worse
  // than an extra one.
  const { data: zones, error: zonesError } = await supabase
    .from("geofences")
    .select("name, latitude, longitude, radius_meters")
    .eq("child_id", childId)
    .eq("is_enabled", true);

  if (zonesError) console.error("AI safe-zone query failed", zonesError);
  const zone = zonesError ? null : safeZoneAt(latitude, longitude, zones ?? []);
  const zoneName = zone ? String(zone.name ?? "a safe zone") : null;

  const { data: recentNotice } = await supabase
    .from("geofence_events")
    .select("id, occurred_at")
    .eq("child_id", childId)
    .eq("event_type", ANOMALY_EVENT_TYPE)
    .order("occurred_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (recentNotice?.occurred_at) {
    const elapsed =
      Date.now() - new Date(recentNotice.occurred_at).getTime();

    if (elapsed < 15 * 60 * 1000) return;
  }

  const { data: history, error } = await supabase
    .from("location_logs")
    .select(LOCATION_COLUMNS)
    .eq("child_id", childId)
    // Earlier points only: the current one is sent separately.
    .lt("recorded_at", recordedAt)
    .order("recorded_at", { ascending: false })
    // Moving children send a point about every 10 s (since 2026-11-04), so
    // read more rows and thin them below to the spacing the model learned.
    .limit(3000);

  if (error) {
    console.error("AI history query failed", error);
    return;
  }

  // Enough history to know what is normal for this child. Both limits can be
  // lowered for a demo with the AI_MIN_HISTORY_POINTS / AI_MIN_BASELINE_DAYS
  // secrets (defaults 100 points over 14 days).
  const minPoints = Number(Deno.env.get("AI_MIN_HISTORY_POINTS") ?? "100");
  const minDays = Number(Deno.env.get("AI_MIN_BASELINE_DAYS") ?? "14");

  const sorted = thinHistory(history ?? []).slice(-500);

  if (sorted.length < minPoints) return;

  // How long this child has been tracked, from their oldest record. (The 500
  // newest records cover only about a day once the watch records every few
  // minutes, so they can't be used for this: the check never passed.)
  const { data: oldest } = await supabase
    .from("location_logs")
    .select("recorded_at")
    .eq("child_id", childId)
    .order("recorded_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  const baselineDays =
    (new Date(recordedAt).getTime() - new Date(oldest?.recorded_at ?? sorted[0].recorded_at).getTime()) /
    86_400_000;

  if (baselineDays < minDays) return;

  const response = await fetch(`${aiUrl.replace(/\/$/, "")}/score`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-SafeTrack-AI-Key": aiKey,
    },
    body: JSON.stringify({
      history: sorted,
      current: {
        latitude,
        longitude,
        accuracy_meters: current.accuracy_meters,
        source: current.source,
        recorded_at: recordedAt,
      },
    }),
  });

  if (!response.ok) {
    console.error("AI service failed", await response.text());
    return;
  }

  const result = await response.json();

  if (!result.ready || !result.is_anomaly) return;

  let details: string;
  if (zoneName) {
    const strong = insideZoneNotice(result.reasons);
    if (!strong.length) return;
    details = `Possible unusual movement inside ${zoneName}: ${strong.join(", ")}. Advisory only.`;
  } else {
    details =
      Array.isArray(result.reasons) && result.reasons.length > 0
        ? `Possible unusual movement: ${result.reasons.join(", ")}. Advisory only.`
        : "Possible unusual movement detected from available location history. Advisory only.";
  }

  const score = Number(result.anomaly_score ?? 0);

  const { error: insertError } = await supabase
    .from("geofence_events")
    .insert({
      child_id: childId,
      geofence_id: null,
      location_log_id: locationLogId,
      event_type: ANOMALY_EVENT_TYPE,
      title: zoneName ? `Unusual movement inside ${zoneName}` : "Unusual movement notice",
      details,
      anomaly_score: score,
      latitude,
      longitude,
      occurred_at: recordedAt,
    });

  // The Guardian is notified by the geofence_events_notify_guardian trigger.
  if (insertError) {
    console.error("anomaly event insert failed", insertError);
  }
}
