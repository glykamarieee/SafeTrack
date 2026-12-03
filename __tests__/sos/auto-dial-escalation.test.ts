/**
 * SOS auto-dial and escalation (panel comments, 2026-12-03). Pure checks: no
 * server, no rows. The database side (escalation after 10 re-alerts) is in
 * supabase/migrations/20261203_sos_escalation_autodial.sql.
 */
jest.mock("../../lib/supabase", () => ({ supabase: { auth: { signOut: () => Promise.resolve({ error: null }) } } }));
jest.mock("expo-intent-launcher", () => ({ startActivityAsync: jest.fn(() => Promise.resolve({ resultCode: 0 })) }));

import { Linking, PermissionsAndroid, Platform } from "react-native";
import * as IntentLauncher from "expo-intent-launcher";

import { autoDial, numberToCall } from "../../lib/autoDial";
import { normalizePhone, phoneProblem } from "../../services/emergencyContactsService";

const numbers = {
  guardianPhone: "09171234567",
  contacts: [
    { phone: null },
    { phone: "09181112222" },
  ],
};

describe("who the child's device calls", () => {
  it("calls the guardian right after the SOS", () => {
    expect(numberToCall(numbers, false)).toBe("09171234567");
  });

  it("calls the first emergency contact with a number after escalation", () => {
    expect(numberToCall(numbers, true)).toBe("09181112222");
  });

  it("falls back when a number is missing", () => {
    expect(numberToCall({ guardianPhone: null, contacts: numbers.contacts }, false)).toBe("09181112222");
    expect(numberToCall({ guardianPhone: "09171234567", contacts: [] }, true)).toBe("09171234567");
    expect(numberToCall({ guardianPhone: null, contacts: [] }, false)).toBeNull();
  });
});

describe("auto-dial", () => {
  const originalOS = Platform.OS;
  afterEach(() => {
    Object.defineProperty(Platform, "OS", { value: originalOS });
    jest.restoreAllMocks();
  });

  it("places the call directly on Android once the Phone permission is allowed", async () => {
    Object.defineProperty(Platform, "OS", { value: "android" });
    jest.spyOn(PermissionsAndroid, "request").mockResolvedValue(PermissionsAndroid.RESULTS.GRANTED);
    await expect(autoDial("0917 123 4567")).resolves.toBe("calling");
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.CALL", { data: "tel:09171234567" });
  });

  it("opens the dialer with the number when the permission is refused (Android)", async () => {
    Object.defineProperty(Platform, "OS", { value: "android" });
    jest.spyOn(PermissionsAndroid, "request").mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
    await expect(autoDial("+639171234567")).resolves.toBe("dialer");
    expect(IntentLauncher.startActivityAsync).toHaveBeenCalledWith("android.intent.action.DIAL", { data: "tel:+639171234567" });
  });

  it("opens the dialer through a tel: link on other platforms", async () => {
    Object.defineProperty(Platform, "OS", { value: "ios" });
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(true);
    await expect(autoDial("+639171234567")).resolves.toBe("dialer");
    expect(open).toHaveBeenCalledWith("tel:+639171234567");
  });

  it("does nothing without a number", async () => {
    await expect(autoDial(null)).resolves.toBe("none");
  });
});

describe("phone numbers", () => {
  it("accepts Philippine mobile formats and strips spaces and dashes", () => {
    expect(phoneProblem("0917-123-4567")).toBeNull();
    expect(phoneProblem("+63 917 123 4567")).toBeNull();
    expect(normalizePhone("(0917) 123-4567")).toBe("09171234567");
  });

  it("rejects text and numbers that are too short", () => {
    expect(phoneProblem("call me")).not.toBeNull();
    expect(phoneProblem("12345")).not.toBeNull();
  });
});
