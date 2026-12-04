import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Device from "expo-device";
import * as Location from "expo-location";
import { Platform } from "react-native";

import { classifySpeed } from "../lib/travelMode";
import { supabase } from "../lib/supabase";
import type {
  ChildMobileContext,
  ChildMobileSosAlert,
  ChildSafeZoneStatus,
  LocationLog,
  TravelMode,
} from "../types/safetrack";


/*
=====================================================
CHILD PHONE CREDENTIALS

A child phone has no Supabase login. Pairing
(pair_child_phone) returns a device token that the
phone keeps and sends with every request.
=====================================================
*/

const CREDENTIALS_KEY = "safetrack.childPhone";

type ChildPhoneCredentials = {
  childId: string;
  deviceToken: string;
};

/** The phone was unlinked (or its token revoked) on the server. */
export class ChildPhoneUnlinkedError extends Error {}

async function readCredentials(): Promise<ChildPhoneCredentials | null> {
  try {
    const raw = await AsyncStorage.getItem(CREDENTIALS_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as Partial<ChildPhoneCredentials>;
    return parsed.childId && parsed.deviceToken
      ? { childId: parsed.childId, deviceToken: parsed.deviceToken }
      : null;
  } catch {
    return null;
  }
}

export async function clearChildPhoneCredentials() {
  await AsyncStorage.removeItem(CREDENTIALS_KEY);
}

/** The child this phone is linked to, or null. */
export async function linkedChildId(): Promise<string | null> {
  return (await readCredentials())?.childId ?? null;
}

export async function hasChildPhoneCredentials() {
  return (await readCredentials()) !== null;
}


/*
=====================================================
DATABASE CALLS
=====================================================
*/

// Raised by child_phone_device() when the token is no longer valid.
const UNLINKED_ERROR_CODE = "28000";

/**
 * Call a child_phone_* database function with this phone's
 * stored credentials.
 */
async function callAsChildPhone<T>(
  functionName:
    | "get_child_phone_state"
    | "record_child_phone_location"
    | "record_child_phone_location_v2"
    | "push_child_phone_live"
    | "trigger_child_phone_sos"
    | "realert_child_phone_sos"
    | "unlink_child_phone"
    | "get_child_phone_emergency_numbers"
    | "record_child_phone_call_attempt",
  args: Record<string, unknown> = {}
): Promise<T> {
  const credentials = await readCredentials();

  if (!credentials) {
    throw new ChildPhoneUnlinkedError(
      "This phone is not linked. Enter a new code from the Guardian."
    );
  }

  const { data, error } = await supabase.rpc(functionName, {
    p_child_id: credentials.childId,
    p_device_token: credentials.deviceToken,
    ...args,
  });

  if (error) {
    if (error.code === UNLINKED_ERROR_CODE) {
      await clearChildPhoneCredentials();
      throw new ChildPhoneUnlinkedError(error.message);
    }

    throw new Error(error.message);
  }

  return data as T;
}


/*
=====================================================
MAPPING
=====================================================
*/

type LocationRow = {
  id: string;
  child_id: string;
  source: string;
  latitude: number;
  longitude: number;
  accuracy_meters: number | null;
  recorded_at: string;
};

function toLocationLog(row: LocationRow | null): LocationLog | null {
  if (!row) return null;

  return {
    id: row.id,
    childId: row.child_id,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
    accuracyMeters: row.accuracy_meters,
    source: row.source,
    recordedAt: row.recorded_at,
  };
}

export type ChildPhoneState = {
  context: ChildMobileContext;
  latestLocation: LocationLog | null;
  safeZoneStatus: ChildSafeZoneStatus;
  activeSos: ChildMobileSosAlert | null;
};


/*
=====================================================
LINK / STATE / UNLINK
=====================================================
*/

export async function linkChildPhone(connectionCode: string) {
  const { data, error } = await supabase.rpc("pair_child_phone", {
    p_code: connectionCode.replace(/\D/g, ""),
    p_platform: Platform.OS,
    p_device_model: Device.modelName ?? null,
  });

  if (error) {
    throw new Error(error.message);
  }

  if (!data?.childId || !data.deviceToken) {
    throw new Error("Unable to link this child phone.");
  }

  const credentials: ChildPhoneCredentials = {
    childId: data.childId,
    deviceToken: data.deviceToken,
  };

  await AsyncStorage.setItem(CREDENTIALS_KEY, JSON.stringify(credentials));
}

export async function fetchChildPhoneState(): Promise<ChildPhoneState> {
  const data = await callAsChildPhone<{
    context: ChildMobileContext;
    latestLocation: LocationRow | null;
    safeZoneStatus: ChildSafeZoneStatus;
    activeSos: ChildMobileSosAlert | null;
  }>("get_child_phone_state");

  const latestLocation = toLocationLog(data.latestLocation);

  return {
    context: { ...data.context, latestLocation },
    latestLocation,
    safeZoneStatus: data.safeZoneStatus,
    activeSos: data.activeSos,
  };
}

export async function unlinkChildPhone() {
  try {
    await callAsChildPhone("unlink_child_phone");
  } catch (error) {
    // Already unlinked on the server: still forget it locally.
    if (!(error instanceof ChildPhoneUnlinkedError)) throw error;
  } finally {
    await clearChildPhoneCredentials();
  }
}


/*
=====================================================
LOCATION
=====================================================
*/

const LOCATION_TIMEOUT_MS = 20_000;

export async function sendCurrentChildPhoneLocation(): Promise<{
  location: LocationLog;
  safeZoneStatus: ChildSafeZoneStatus;
}> {
  const permission = await Location.requestForegroundPermissionsAsync();

  if (permission.status !== "granted") {
    throw new Error(
      "Location permission is required to share this phone's location with the Guardian."
    );
  }

  // With location turned off, or no signal, getCurrentPositionAsync never
  // settles; the child gets a clear message instead of a button that hangs.
  if (!(await Location.hasServicesEnabledAsync())) {
    throw new Error("Location is turned off on this phone. Turn on Location in the phone's settings, then try again.");
  }

  const position = await Promise.race([
    Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error("No location signal right now. Move near a window or outdoors, then try again.")),
        LOCATION_TIMEOUT_MS
      )
    ),
  ]);

  const speed = position.coords.speed != null && position.coords.speed >= 0 ? position.coords.speed : null;
  return recordChildPhoneLocation(
    position.coords.latitude,
    position.coords.longitude,
    position.coords.accuracy,
    { speedMps: speed, headingDegrees: position.coords.heading, ...classifySpeed(speed, position.coords.accuracy) }
  );
}

/**
 * Stores one location for the linked child (`record_child_phone_location`).
 * Used by the "Send latest location" button and the background task.
 */
export type PhoneMotion = {
  speedMps: number | null;
  headingDegrees?: number | null;
  mode: TravelMode;
  confidence: number;
};

// record_child_phone_location_v2 (migration 20261104) also stores speed and
// travel mode. Until the migration runs, fall back to the original once.
let motionFunction = true;

export async function recordChildPhoneLocation(
  latitude: number,
  longitude: number,
  accuracyMeters: number | null,
  motion?: PhoneMotion
): Promise<{
  location: LocationLog;
  safeZoneStatus: ChildSafeZoneStatus;
}> {
  const base = {
    p_latitude: latitude,
    p_longitude: longitude,
    p_accuracy_meters: accuracyMeters,
  };
  type Result = { location: LocationRow; safeZoneStatus: ChildSafeZoneStatus };
  let data: Result | null = null;

  if (motion && motionFunction) {
    try {
      data = await callAsChildPhone<Result>("record_child_phone_location_v2", {
        ...base,
        p_speed_mps: motion.speedMps,
        p_heading_degrees: motion.headingDegrees != null && motion.headingDegrees >= 0 ? motion.headingDegrees : null,
        p_travel_mode: motion.mode,
        p_mode_confidence: Math.round(motion.confidence * 100) / 100,
      });
    } catch (reason) {
      if (reason instanceof Error && /could not find the function|PGRST202/i.test(reason.message)) {
        motionFunction = false;
      } else {
        throw reason;
      }
    }
  }

  if (!data) {
    data = await callAsChildPhone<Result>("record_child_phone_location", base);
  }

  return {
    location: toLocationLog(data.location)!,
    safeZoneStatus: data.safeZoneStatus,
  };
}

// push_child_phone_live (migration 20261108). Until it exists, ask again only
// every LIVE_RETRY_MS (the migration can be applied while the phone shares).
const LIVE_RETRY_MS = 10 * 60_000;
let liveMissingUntil = 0;

/**
 * Sends one fix for the guardian's live map (not saved). Returns whether a
 * guardian is watching, so the caller keeps the 1-second pace or goes back
 * to the normal one; null when live updates are unavailable.
 */
export async function pushChildPhoneLive(
  latitude: number,
  longitude: number,
  accuracyMeters: number | null,
  recordedAt: number,
  motion: PhoneMotion,
): Promise<boolean | null> {
  if (Date.now() < liveMissingUntil) return null;
  try {
    const data = await callAsChildPhone<{ live?: boolean }>("push_child_phone_live", {
      p_latitude: latitude,
      p_longitude: longitude,
      p_accuracy_meters: accuracyMeters,
      p_recorded_at: new Date(recordedAt).toISOString(),
      p_speed_mps: motion.speedMps,
      p_heading_degrees: motion.headingDegrees != null && motion.headingDegrees >= 0 ? motion.headingDegrees : null,
      p_travel_mode: motion.mode,
      p_mode_confidence: Math.round(motion.confidence * 100) / 100,
    });
    return Boolean(data?.live);
  } catch (reason) {
    if (reason instanceof Error && /could not find the function|PGRST202/i.test(reason.message)) {
      liveMissingUntil = Date.now() + LIVE_RETRY_MS;
      return null;
    }
    throw reason;
  }
}


/*
=====================================================
SOS
=====================================================
*/

/** Who the phone auto-dials: the guardian, then (after escalation) the emergency contacts. */
export type EmergencyNumbers = {
  guardianName: string | null;
  guardianPhone: string | null;
  contacts: { name: string; phone: string | null; relationship: string | null }[];
  activeSos: { id: string; escalated: boolean; escalatedAt: string | null; realertCount: number } | null;
};

export async function getChildPhoneEmergencyNumbers(): Promise<EmergencyNumbers> {
  return callAsChildPhone<EmergencyNumbers>("get_child_phone_emergency_numbers");
}

/**
 * Records an automatic call (chairman's comment; migration 20261205): the SOS,
 * who was called, the number and what happened on the phone.
 */
export type CallOutcome = "placed" | "dialer_opened" | "no_number" | "failed";

export async function recordChildPhoneCallAttempt(input: {
  sosId: string | null;
  number: string | null;
  target: "guardian" | "emergency_contact";
  outcome: CallOutcome;
}): Promise<void> {
  await callAsChildPhone("record_child_phone_call_attempt", {
    p_sos_alert_id: input.sosId,
    p_number: input.number,
    p_target: input.target,
    p_outcome: input.outcome,
  });
}

export async function triggerChildPhoneSos(): Promise<ChildMobileSosAlert> {
  return callAsChildPhone<ChildMobileSosAlert>("trigger_child_phone_sos");
}

export async function realertChildPhoneSos(
  sosId: string
): Promise<ChildMobileSosAlert | null> {
  return callAsChildPhone<ChildMobileSosAlert | null>(
    "realert_child_phone_sos",
    { p_sos_id: sosId }
  );
}
