/**
 * Integration testing after the final oral defense (2026-12-03): User Settings
 * Module to Tap-and-Shake SOS Confirmation and Re-Alert Module. The number and
 * emergency contact the guardian saves are the ones the child's phone calls.
 */
jest.mock("expo-intent-launcher", () => ({ startActivityAsync: jest.fn(() => Promise.resolve({ resultCode: 0 })) }));

import { PermissionsAndroid, Platform } from "react-native";
import * as IntentLauncher from "expo-intent-launcher";

import { autoDial, numberToCall } from "../../lib/autoDial";
import { supabase } from "../../lib/supabase";
import { addEmergencyContact, setMyPhoneNumber } from "../../services/emergencyContactsService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";
import { CHILD, TOKEN, childPhoneSos, cleanUp, phone } from "./revisionHelpers";

jest.setTimeout(180_000);
let before: string | null = null;

beforeAll(async () => {
  await signInAs(accounts.guardianWithChild);
  const me = (await supabase.auth.getUser()).data.user!.id;
  before = (await supabase.from("persons").select("phone_number").eq("id", me).single()).data?.phone_number ?? null;
});
afterAll(async () => {
  await cleanUp();
  await setMyPhoneNumber(before ?? "").catch(() => undefined);
  await signOutLocally();
});

test("INT-051: Child's phone calls the numbers saved in the guardian's settings", async () => {
  await setMyPhoneNumber("0917 555 0101");
  await addEmergencyContact({ childId: CHILD, fullName: "UT Tita Contact", relationship: "Tita", phoneNumber: "0918-555-0202" });

  await childPhoneSos();
  const { data: numbers, error } = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: TOKEN });
  expect(error).toBeNull();
  expect(numbers.guardianPhone).toBe("09175550101");
  expect(numbers.contacts.map((c: { phone: string }) => c.phone)).toContain("09185550202");

  Object.defineProperty(Platform, "OS", { value: "android" });
  jest.spyOn(PermissionsAndroid, "request").mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
  await expect(autoDial(numberToCall(numbers, numbers.activeSos.escalated))).resolves.toBe("calling");
  expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.CALL", { data: "tel:09175550101" });
  recordActual(MODULE, "INT-051", "The child's phone read the guardian's saved number 09175550101 and the contact UT Tita Contact (09185550202), and called 09175550101 right after the SOS.");
});
