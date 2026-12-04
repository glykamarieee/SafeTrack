import { supabase } from "../lib/supabase";
import type { SosAlert, SosAlertStatus } from "../types/safetrack";

export function mapSosRow(row: any, childName = "Child"): SosAlert {
  return {
    id: row.id,
    childId: row.child_id,
    childName,
    guardianId: row.guardian_id,
    status: row.status as SosAlertStatus,
    activationMethod: row.activation_method,
    isTestAlert: Boolean(row.is_test),
    locationLogId: row.location_log_id ?? undefined,
    locationSource: row.location_source ?? undefined,
    latitude:
      row.latitude === null || row.latitude === undefined
        ? undefined
        : Number(row.latitude),
    longitude:
      row.longitude === null || row.longitude === undefined
        ? undefined
        : Number(row.longitude),
    accuracyMeters:
      row.accuracy_meters === null || row.accuracy_meters === undefined
        ? undefined
        : Number(row.accuracy_meters),
    triggeredAt: row.triggered_at,
    acknowledgedAt: row.acknowledged_at ?? undefined,
    realertCount: row.realert_count ?? 0,
    // Set after 10 unanswered re-alerts (migration 20261203_sos_escalation_autodial).
    escalatedAt: row.escalated_at ?? null,
    escalatedTo: Array.isArray(row.escalated_to) ? row.escalated_to : [],
  };
}

export async function fetchSosAlertsForChild(
  childId: string,
  childName = "Child"
): Promise<SosAlert[]> {
  const { data, error } = await supabase
    .from("sos_alerts")
    .select("*")
    .eq("child_id", childId)
    .order("triggered_at", { ascending: false });

  if (error) throw error;
  return (data ?? []).map((row) => mapSosRow(row, childName));
}

export async function fetchAllSosAlerts(): Promise<SosAlert[]> {
  const { data, error } = await supabase
    .from("sos_alerts")
    .select("*")
    .order("triggered_at", { ascending: false });

  if (error) throw error;
  return (data ?? []).map((row) => mapSosRow(row));
}

/** Active SOS alerts of all the guardian's children (RLS limits the rows). */
export async function fetchActiveSosAlerts(): Promise<SosAlert[]> {
  const { data, error } = await supabase
    .from("sos_alerts")
    .select("*")
    .eq("status", "active")
    .order("triggered_at", { ascending: false });

  if (error) throw error;
  return (data ?? []).map((row) => mapSosRow(row));
}

export async function acknowledgeSosAlert(alertId: string): Promise<void> {
  const { error } = await supabase.rpc("acknowledge_my_sos_alert", {
    p_alert_id: alertId,
  });

  if (error) throw error;
}

/**
 * Live SOS changes for the signed-in guardian: new alerts, re-alerts and
 * acknowledgements. RLS limits the stream to the guardian's own alerts.
 * Returns an unsubscribe function.
 */
export function subscribeToGuardianSos(
  guardianId: string,
  onRow: (row: Record<string, unknown>, change: { event: string; old: Record<string, unknown> }) => void,
) {
  // A unique topic per subscription: supabase.channel() returns an existing
  // channel with the same topic, and removeChannel() is async, so a quick
  // remount would add callbacks to an already-subscribed channel and throw
  // "cannot add postgres_changes callbacks ... after subscribe()".
  const channel = supabase
    .channel(`guardian-sos-${guardianId}-${uniqueSuffix()}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "sos_alerts", filter: `guardian_id=eq.${guardianId}` },
      (payload) => {
        if (payload.new && typeof payload.new === "object") {
          onRow(payload.new as Record<string, unknown>, {
            event: payload.eventType,
            old: (payload.old ?? {}) as Record<string, unknown>,
          });
        }
      },
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

/**
 * New safety events (safe-zone entry/exit, possible anomaly, watch
 * disconnected, inactivity) for the given children, live. RLS limits the
 * stream to the guardian's own children. Needs geofence_events in the
 * supabase_realtime publication (migration 20261017). Returns an unsubscribe
 * function.
 */
export function subscribeToChildSafetyEvents(childIds: string[], onRow: (row: Record<string, unknown>) => void) {
  if (childIds.length === 0) return () => undefined;

  const channel = supabase
    .channel(`guardian-events-${uniqueSuffix()}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "geofence_events", filter: `child_id=in.(${childIds.join(",")})` },
      (payload) => {
        if (payload.new && typeof payload.new === "object") onRow(payload.new as Record<string, unknown>);
      },
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

function uniqueSuffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * What happened during an SOS (migration 20261205): the automatic calls placed
 * by the child's device, the notification attempts, and who acknowledged it
 * when it was not the primary Guardian.
 */
export type SosCallAttempt = {
  id: string;
  sos_alert_id: string | null;
  device_type: "mobile" | "smartwatch";
  target: "guardian" | "emergency_contact";
  number_dialed: string | null;
  outcome: "placed" | "dialer_opened" | "no_number" | "no_line" | "failed";
  attempted_at: string;
};

export type SosNotificationAttempt = {
  sos_alert_id: string;
  kind: "sos" | "realert" | "escalation";
  attempt_no: number;
  recipient_name: string | null;
  channel: "push" | "call";
  created_at: string;
};

export async function fetchSosFollowUp(alertIds: string[]): Promise<{
  calls: SosCallAttempt[];
  notifications: SosNotificationAttempt[];
}> {
  if (!alertIds.length) return { calls: [], notifications: [] };
  const [calls, notifications] = await Promise.all([
    supabase.from("sos_call_attempts").select("*").in("sos_alert_id", alertIds).order("attempted_at"),
    supabase
      .from("sos_notification_attempts")
      .select("sos_alert_id, kind, attempt_no, recipient_name, channel, created_at")
      .in("sos_alert_id", alertIds)
      .order("created_at"),
  ]);
  // Before the migration the tables do not exist: show nothing extra.
  return {
    calls: calls.error ? [] : ((calls.data ?? []) as SosCallAttempt[]),
    notifications: notifications.error ? [] : ((notifications.data ?? []) as SosNotificationAttempt[]),
  };
}

export async function fetchAcknowledgerName(alertId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("sos_acknowledger_name", { p_alert_id: alertId });
  return error ? null : ((data as string | null) ?? null);
}
