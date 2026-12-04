/**
 * Integration testing after the final oral defense (2026-12-03): Smartwatch and
 * Mobile Location Tracking Module to Tap-and-Shake SOS Confirmation and
 * Re-Alert Module. The watch, sending its usual battery/network/model values,
 * reads the numbers to auto-dial during its SOS (fix of migration 20261203c).
 * Uses UT Child One's test watch (not the real watch); the SOS is cancelled.
 */
import { generateWatchConnectionCode } from "../../services/watchPairingService";
import { setMyPhoneNumber } from "../../services/emergencyContactsService";
import { supabase } from "../../lib/supabase";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { LAPU, MODULE, deviceClient, pairWatch, watchCancelSos, watchSos, type WatchSession } from "./helpers";

jest.setTimeout(180_000);
const TEST_WATCH = "ST-WATCH-NFEGJ9K6";
const device = deviceClient();
let watch: WatchSession;
let sosId = "";
let before: string | null = null;

beforeAll(async () => {
  await signInAs(accounts.guardianWithChild);
  const me = (await supabase.auth.getUser()).data.user!.id;
  before = (await supabase.from("persons").select("phone_number").eq("id", me).single()).data?.phone_number ?? null;
  const code = await generateWatchConnectionCode({ watchId: TEST_WATCH });
  watch = await pairWatch(device, TEST_WATCH, code.connectionCode);
});
afterAll(async () => {
  if (sosId) await watchCancelSos(device, watch, sosId);
  await signInAs(accounts.guardianWithChild);
  await setMyPhoneNumber(before ?? "").catch(() => undefined);
  await signOutLocally();
});

test("INT-054: Watch reads the guardian's number to auto-dial during its SOS", async () => {
  await setMyPhoneNumber("09171234567");
  const sos = await watchSos(device, watch, LAPU, "tap_and_hold");
  expect(sos.error).toBeNull();
  sosId = String((sos.data as any).sosAlertId ?? (sos.data as any).id ?? (sos.data as any).alertId);

  const { data, error } = await device.rpc("get_watch_emergency_numbers", {
    p_watch_id: watch.watchId, p_device_token: watch.deviceToken,
    p_battery_percent: 80, p_network_type: "Wi-Fi", p_device_model: "SM-L325F",
  });
  expect(error).toBeNull();
  expect(data.ok).toBe(true);
  expect(data.guardianPhone).toBe("09171234567");
  expect(data.activeSos).toBeTruthy();
  expect(data.activeSos.escalated).toBe(false);
  recordActual(MODULE, "INT-054", `The watch (sending battery, network and model) got ok = true, the guardian's number ${data.guardianPhone} and its active SOS (escalated: false), so it can auto-dial once it has a mobile line.`);
});
