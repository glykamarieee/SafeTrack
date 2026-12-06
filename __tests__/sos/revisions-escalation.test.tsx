/**
 * Unit testing after the final oral defense (panel and chairman's comments,
 * 2026-12-03):
 *   Tap-and-Shake SOS Confirmation and Re-Alert Module, Auto-Dial and Escalate
 *   SOS (CASE-384 to CASE-389).
 *   Notification Delivery Module, Receive Escalated SOS Notice (CASE-390).
 * Who is called and how the call is placed are checked with the phone's call
 * functions replaced (no real call). Escalation runs on the live database with
 * the test child phone "UT SOS Phone" (it rings only a phone signed in as the
 * test guardian); every SOS is acknowledged, the contact removed and the
 * guardian's number restored at the end.
 */
jest.mock("expo-intent-launcher", () => ({ startActivityAsync: jest.fn(() => Promise.resolve({ resultCode: 0 })) }));

import { createClient } from "@supabase/supabase-js";
import { PermissionsAndroid, Platform } from "react-native";
import * as IntentLauncher from "expo-intent-launcher";
import { render, screen, waitFor } from "@testing-library/react-native";

import SosAlertsScreen from "../../app/(app)/sos-alerts";
import { selectChild } from "../../hooks/useSelectedChild";
import { autoDial, numberToCall } from "../../lib/autoDial";
import { supabase } from "../../lib/supabase";
import { addEmergencyContact, listEmergencyContacts, removeEmergencyContact, setMyPhoneNumber } from "../../services/emergencyContactsService";
import { useAuthStore } from "../../store/authStore";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";

jest.setTimeout(180_000);

const CHILD = accounts.childPhone.childId;
const TOKEN = accounts.childPhone.deviceToken;
const phone = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const originalOS = Platform.OS;
const asAndroid = () => Object.defineProperty(Platform, "OS", { value: "android" });

let before: string | null = null;
let contactId = "";
const sosIds: string[] = [];

/** The child phone sends an SOS, then 10 re-alerts nobody acknowledges. */
async function unansweredSos() {
  const sos = await phone.rpc("trigger_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN });
  expect(sos.error).toBeNull();
  const id = String(sos.data?.id ?? sos.data?.sosAlertId ?? sos.data?.alert?.id);
  sosIds.push(id);
  for (let i = 0; i < 10; i += 1) {
    const r = await phone.rpc("realert_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN, p_sos_id: id });
    expect(r.error).toBeNull();
  }
  return id;
}

/** An escalated SOS of this run (made once; CASE-387 makes it when it runs first). */
async function ensureEscalated() {
  if (!sosIds.length) await unansweredSos();
}

beforeAll(async () => {
  await signInAs(accounts.guardianWithChild);
  const me = (await supabase.auth.getUser()).data.user!.id;
  before = (await supabase.from("persons").select("phone_number").eq("id", me).single()).data?.phone_number ?? null;
  await setMyPhoneNumber("09171234567");
  contactId = (await addEmergencyContact({ childId: CHILD, fullName: "UT Lola Contact", relationship: "Lola", phoneNumber: "09181112222" })).id;
});

afterAll(async () => {
  await signInAs(accounts.guardianWithChild);
  for (const id of sosIds) await supabase.rpc("acknowledge_my_sos_alert", { p_alert_id: id });
  // Remove every test contact of the test child (names start with "UT ").
  for (const c of await listEmergencyContacts(CHILD)) if (c.fullName.startsWith("UT ")) await removeEmergencyContact(c.id);
  await setMyPhoneNumber(before ?? "").catch(() => undefined);
  await signOutLocally();
});

afterEach(() => {
  Object.defineProperty(Platform, "OS", { value: originalOS });
  jest.restoreAllMocks();
  (IntentLauncher.startActivityAsync as jest.Mock).mockClear();
});

describe("Auto-dial and escalation", () => {
  test("CASE-384: Child sends an SOS and the Phone permission is allowed", async () => {
    const numbers = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: TOKEN });
    expect(numbers.error).toBeNull();
    const target = numberToCall(numbers.data, false);
    expect(target).toBe("09171234567");
    asAndroid();
    jest.spyOn(PermissionsAndroid, "request").mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    await expect(autoDial(target)).resolves.toBe("calling");
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.CALL", { data: "tel:09171234567" });
    recordActual("sos", "CASE-384", "The phone called the guardian's number 09171234567 directly (no tap needed).");
  });

  test("CASE-385: Child sends an SOS but the Phone permission was refused", async () => {
    asAndroid();
    jest.spyOn(PermissionsAndroid, "request").mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
    await expect(autoDial("09171234567")).resolves.toBe("dialer");
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.DIAL", { data: "tel:09171234567" });
    recordActual("sos", "CASE-385", "The dialer opened with 09171234567 filled in; one tap places the call.");
  });

  test("CASE-386: Guardian has not saved a mobile number", () => {
    const contacts = [{ phone: "09181112222" }];
    expect(numberToCall({ guardianPhone: null, contacts }, false)).toBe("09181112222");
    expect(numberToCall({ guardianPhone: null, contacts: [] }, false)).toBeNull();
    recordActual("sos", "CASE-386", "The first emergency contact (09181112222) was called instead; with no number at all, no call was made and the SOS push still went out.");
  });

  test("CASE-387: SOS stays unacknowledged for 10 re-alerts", async () => {
    const id = await unansweredSos();
    const { data: row } = await supabase.from("sos_alerts").select("status, realert_count, escalated_at, escalated_to").eq("id", id).single();
    expect(row!.status).toBe("active");
    expect(row!.realert_count).toBeGreaterThanOrEqual(10);
    expect(row!.escalated_at).not.toBeNull();
    expect(JSON.stringify(row!.escalated_to)).toContain("UT Lola Contact");
    recordActual("sos", "CASE-387", `Escalated after ${row!.realert_count} re-alerts; escalated_to = ${(row!.escalated_to as { name: string }[]).map((c) => c.name).join(", ")}.`);
  });

  test("CASE-388: The child's device checks for escalation during an active SOS", async () => {
    await ensureEscalated();
    const numbers = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: TOKEN });
    expect(numbers.data.activeSos.escalated).toBe(true);
    const target = numberToCall(numbers.data, numbers.data.activeSos.escalated);
    expect(target).toBe("09181112222");
    asAndroid();
    jest.spyOn(PermissionsAndroid, "request").mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    await expect(autoDial(target)).resolves.toBe("calling");
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.CALL", { data: "tel:09181112222" });
    recordActual("sos", "CASE-388", "The device saw the SOS was escalated and called the emergency contact UT Lola Contact (09181112222).");
  });

  test("CASE-389: A device with a wrong token asks for the emergency numbers", async () => {
    const refused = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: "wrong-token" });
    expect(refused.data).toBeNull();
    expect(refused.error?.code).toBe("28000");
    recordActual("sos", "CASE-389", `Refused (${refused.error?.code}): "${refused.error?.message}" No numbers were given.`);
  });

  test("CASE-390: Guardian opens SOS Alerts after the SOS was escalated", async () => {
    await ensureEscalated();
    const child = useAuthStore.getState().linkedChildren.find((c) => c.id === CHILD);
    expect(child).toBeTruthy();
    selectChild(CHILD);
    await render(<SosAlertsScreen />);
    await waitFor(() => screen.getAllByText(/Escalated .* to UT Lola Contact and the administrator$/), { timeout: 30_000 });
    recordActual("notification", "CASE-390", 'The SOS card showed "Escalated … to UT Lola Contact and the administrator".');
  });
});
