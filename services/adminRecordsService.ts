import { placeCell } from "../lib/places";
import { supabase } from "../lib/supabase";
import { philippineDayRange } from "./activityHistoryService";

/**
 * Administrator record lists. Read directly from the tables: RLS lets
 * administrators read them (`is_safetrack_admin()` SELECT policies on
 * sos_alerts, location_logs and geofence_events) and nobody else sees other
 * families' rows. Child names come from `persons` (admins may read them).
 */

export type AdminRecordKind = "sos" | "location" | "safety";

export type AdminRecord = {
  id: string;
  kind: AdminRecordKind;
  childId: string | null;
  childName: string;
  title: string;
  detail: string;
  occurredAt: string;
  latitude: number | null;
  longitude: number | null;
  /** SOS status, location source, or event type. */
  tag: string;
  /** Street address, when one is already cached for this spot (location_places). */
  place?: string | null;
};

export type AdminRecordPage = { records: AdminRecord[]; hasMore: boolean; total: number };

export const ADMIN_PAGE_SIZE = 50;

const METHOD_LABELS: Record<string, string> = {
  tap_and_hold: "tap and hold",
  tap_hold: "tap and hold",
  manual_button: "button",
  shake: "shake",
};

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

async function childNames(ids: (string | null)[]) {
  const unique = Array.from(new Set(ids.filter((id): id is string => Boolean(id))));
  const names = new Map<string, string>();
  if (!unique.length) return names;

  const { data, error } = await supabase.from("persons").select("id, full_name").in("id", unique);
  if (error) throw error;
  (data ?? []).forEach((row) => names.set(String(row.id), String(row.full_name ?? "Unknown child")));

  return names;
}

/**
 * One page of records between two Philippine dates (inclusive), newest first.
 * Fetches one extra row to know whether another page exists.
 */
export async function fetchAdminRecords(
  kind: AdminRecordKind,
  fromKey: string,
  toKey: string,
  page: number,
): Promise<AdminRecordPage> {
  const result = await fetchRecordPage(kind, fromKey, toKey, page);
  return { ...result, records: await withPlaces(result.records) };
}

/**
 * Adds addresses already saved by the guardian apps (no new lookups here: one
 * page can hold 50 spots and the free address service allows one per second).
 * Before migration 20261104 the table is missing and records stay as they are.
 */
async function withPlaces(records: AdminRecord[]): Promise<AdminRecord[]> {
  const cells = [
    ...new Set(
      records.filter((record) => record.latitude != null && record.longitude != null).map((record) => placeCell(record.latitude!, record.longitude!)),
    ),
  ];
  if (cells.length === 0) return records;
  const { data, error } = await supabase.from("location_places").select("cell, label").in("cell", cells);
  if (error || !data) return records;
  const labels = new Map(data.map((row) => [String(row.cell), String(row.label)]));
  return records.map((record) =>
    record.latitude != null && record.longitude != null
      ? { ...record, place: labels.get(placeCell(record.latitude, record.longitude)) ?? null }
      : record,
  );
}

async function fetchRecordPage(
  kind: AdminRecordKind,
  fromKey: string,
  toKey: string,
  page: number,
): Promise<AdminRecordPage> {
  const start = philippineDayRange(fromKey).start;
  const end = philippineDayRange(toKey).end;
  const first = page * ADMIN_PAGE_SIZE;
  const last = first + ADMIN_PAGE_SIZE; // one extra row

  if (kind === "sos") {
    const { data, error, count } = await supabase
      .from("sos_alerts")
      .select("id, child_id, status, activation_method, triggered_at, acknowledged_at, realert_count, is_test, latitude, longitude", { count: "exact" })
      .gte("triggered_at", start)
      .lt("triggered_at", end)
      .order("triggered_at", { ascending: false })
      .range(first, last);
    if (error) throw error;

    const rows = data ?? [];
    const names = await childNames(rows.map((row) => row.child_id));
    return {
      hasMore: rows.length > ADMIN_PAGE_SIZE,
      total: count ?? rows.length,
      records: rows.slice(0, ADMIN_PAGE_SIZE).map((row) => ({
        id: String(row.id),
        kind,
        childId: row.child_id,
        childName: names.get(String(row.child_id)) ?? "Unknown child",
        title: row.is_test ? "Test SOS" : "SOS alert",
        detail: [
          `Activated by ${METHOD_LABELS[String(row.activation_method)] ?? String(row.activation_method ?? "unknown")}`,
          row.realert_count ? `re-alerted ${row.realert_count}×` : null,
          row.acknowledged_at ? `acknowledged ${new Date(row.acknowledged_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}` : null,
        ]
          .filter(Boolean)
          .join(" · "),
        occurredAt: String(row.triggered_at),
        latitude: numberOrNull(row.latitude),
        longitude: numberOrNull(row.longitude),
        tag: String(row.status),
      })),
    };
  }

  if (kind === "location") {
    const { data, error, count } = await supabase
      .from("location_logs")
      .select("id, child_id, source, latitude, longitude, accuracy_meters, location_label, recorded_at", { count: "exact" })
      .gte("recorded_at", start)
      .lt("recorded_at", end)
      .order("recorded_at", { ascending: false })
      .range(first, last);
    if (error) throw error;

    const rows = data ?? [];
    const names = await childNames(rows.map((row) => row.child_id));
    return {
      hasMore: rows.length > ADMIN_PAGE_SIZE,
      total: count ?? rows.length,
      records: rows.slice(0, ADMIN_PAGE_SIZE).map((row) => ({
        id: String(row.id),
        kind,
        childId: row.child_id,
        childName: names.get(String(row.child_id)) ?? "Unknown child",
        title: row.location_label ? String(row.location_label) : "Location record",
        detail: `${Number(row.latitude).toFixed(5)}, ${Number(row.longitude).toFixed(5)}${
          row.accuracy_meters != null ? ` · ±${Math.round(Number(row.accuracy_meters))} m` : ""
        }`,
        occurredAt: String(row.recorded_at),
        latitude: numberOrNull(row.latitude),
        longitude: numberOrNull(row.longitude),
        tag: row.source === "mobile" ? "phone" : "watch",
      })),
    };
  }

  const { data, error, count } = await supabase
    .from("geofence_events")
    .select("id, child_id, event_type, title, details, latitude, longitude, occurred_at", { count: "exact" })
    .gte("occurred_at", start)
    .lt("occurred_at", end)
    .order("occurred_at", { ascending: false })
    .range(first, last);
  if (error) throw error;

  const rows = data ?? [];
  const names = await childNames(rows.map((row) => row.child_id));
  return {
    hasMore: rows.length > ADMIN_PAGE_SIZE,
    total: count ?? rows.length,
    records: rows.slice(0, ADMIN_PAGE_SIZE).map((row) => ({
      id: String(row.id),
      kind,
      childId: row.child_id,
      childName: names.get(String(row.child_id)) ?? "Unknown child",
      title: String(row.title ?? "Safety event"),
      detail: String(row.details ?? ""),
      occurredAt: String(row.occurred_at),
      latitude: numberOrNull(row.latitude),
      longitude: numberOrNull(row.longitude),
      tag: String(row.event_type).replaceAll("_", " "),
    })),
  };
}

/** Today's date key ("YYYY-MM-DD") in Philippine time. */
export function philippineTodayKey(now = new Date()) {
  return new Date(now.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
}

function shiftDayKey(key: string, days: number) {
  const date = new Date(`${key}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export type AdminActivityItem = {
  id: string;
  kind: "sos" | "event";
  /** SOS status or geofence event type. */
  type: string;
  childName: string;
  title: string;
  detail: string;
  occurredAt: string;
};

/** The newest SOS alerts and safety events, merged, newest first. */
export async function fetchAdminActivityFeed(limit = 12): Promise<AdminActivityItem[]> {
  const [sos, events] = await Promise.all([
    supabase
      .from("sos_alerts")
      .select("id, child_id, status, activation_method, triggered_at, is_test")
      .order("triggered_at", { ascending: false })
      .limit(limit),
    supabase
      .from("geofence_events")
      .select("id, child_id, event_type, title, details, occurred_at")
      .order("occurred_at", { ascending: false })
      .limit(limit),
  ]);
  if (sos.error) throw sos.error;
  if (events.error) throw events.error;

  const names = await childNames([...(sos.data ?? []), ...(events.data ?? [])].map((row) => row.child_id));
  const items: AdminActivityItem[] = [
    ...(sos.data ?? []).map((row) => ({
      id: `sos:${row.id}`,
      kind: "sos" as const,
      type: String(row.status),
      childName: names.get(String(row.child_id)) ?? "Unknown child",
      title: row.is_test ? "Test SOS" : "SOS alert",
      detail: `Activated by ${METHOD_LABELS[String(row.activation_method)] ?? String(row.activation_method ?? "unknown")}`,
      occurredAt: String(row.triggered_at),
    })),
    ...(events.data ?? []).map((row) => ({
      id: `event:${row.id}`,
      kind: "event" as const,
      type: String(row.event_type),
      childName: names.get(String(row.child_id)) ?? "Unknown child",
      title: String(row.title ?? "Safety event"),
      detail: String(row.details ?? ""),
      occurredAt: String(row.occurred_at),
    })),
  ];
  return items.sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt)).slice(0, limit);
}

export type AdminDayCount = { day: string; locations: number; sos: number; events: number };

/** Location records, SOS alerts and safety events per Philippine day, oldest first. */
export async function fetchAdminWeek(days = 7): Promise<AdminDayCount[]> {
  const today = philippineTodayKey();
  const keys = Array.from({ length: days }, (_, index) => shiftDayKey(today, index - (days - 1)));
  const count = async (table: string, column: string, key: string) => {
    const range = philippineDayRange(key);
    const { count: value, error } = await supabase
      .from(table)
      .select("id", { count: "exact", head: true })
      .gte(column, range.start)
      .lt(column, range.end);
    if (error) throw error;
    return value ?? 0;
  };
  return Promise.all(
    keys.map(async (day) => {
      const [locations, sos, events] = await Promise.all([
        count("location_logs", "recorded_at", day),
        count("sos_alerts", "triggered_at", day),
        count("geofence_events", "occurred_at", day),
      ]);
      return { day, locations, sos, events };
    }),
  );
}

/**
 * Active SOS alerts escalated after 10 unanswered re-alerts (panel comment,
 * 2026-12-03; migration 20261203_sos_escalation_autodial). The admin sees who
 * the child is, the guardian's number and the emergency contacts, so the
 * barangay/school can follow up. Empty until the migration is applied.
 */
export type EscalatedSos = {
  id: string;
  childId: string;
  childName: string;
  guardianName: string | null;
  guardianPhone: string | null;
  triggeredAt: string;
  escalatedAt: string;
  realertCount: number;
  latitude: number | null;
  longitude: number | null;
  contacts: { name: string; phone: string | null; pushed: boolean }[];
};

export async function fetchEscalatedSos(): Promise<EscalatedSos[]> {
  const { data, error } = await supabase
    .from("sos_alerts")
    .select("*")
    .eq("status", "active")
    .not("escalated_at", "is", null)
    .order("escalated_at", { ascending: false })
    .limit(20);
  if (error) return []; // column missing before the migration
  const rows = (data ?? []) as Record<string, any>[];
  if (!rows.length) return [];

  const ids = [...new Set(rows.flatMap((row) => [row.child_id, row.guardian_id]).filter(Boolean).map(String))];
  const { data: people } = await supabase.from("persons").select("id, full_name, phone_number").in("id", ids);
  const byId = new Map((people ?? []).map((person) => [String(person.id), person]));

  return rows.map((row) => ({
    id: String(row.id),
    childId: String(row.child_id),
    childName: byId.get(String(row.child_id))?.full_name ?? "Unknown child",
    guardianName: byId.get(String(row.guardian_id))?.full_name ?? null,
    guardianPhone: byId.get(String(row.guardian_id))?.phone_number ?? null,
    triggeredAt: String(row.triggered_at),
    escalatedAt: String(row.escalated_at),
    realertCount: Number(row.realert_count ?? 0),
    latitude: numberOrNull(row.latitude),
    longitude: numberOrNull(row.longitude),
    contacts: Array.isArray(row.escalated_to) ? row.escalated_to : [],
  }));
}
