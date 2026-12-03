import { Linking, PermissionsAndroid, Platform } from "react-native";
import * as IntentLauncher from "expo-intent-launcher";

/**
 * Auto-dial for the SOS (chairman's comment, 2026-12-03).
 *
 * Android: asks once for the "Phone calls" permission, then places the call
 * directly (ACTION_CALL), so the child does not have to tap anything. Without
 * the permission (or on iOS/web) it opens the dialer with the number filled
 * in, which needs one tap.
 *
 * Returns how it went: "calling", "dialer" or "none" (no number).
 */
export async function autoDial(number: string | null | undefined): Promise<"calling" | "dialer" | "none"> {
  const tel = String(number ?? "").replace(/[^\d+]/g, "");
  if (!tel) return "none";

  if (Platform.OS === "android") {
    try {
      const granted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CALL_PHONE, {
        title: "Call your guardian during an SOS",
        message: "SafeTrack calls your guardian automatically when you send an SOS.",
        buttonPositive: "Allow",
        buttonNegative: "Not now",
      });
      if (granted === PermissionsAndroid.RESULTS.GRANTED) {
        // Not awaited: the promise only resolves when the call screen closes.
        void IntentLauncher.startActivityAsync("android.intent.action.CALL", { data: `tel:${tel}` }).catch(() => undefined);
        return "calling";
      }
    } catch {
      // Fall through to the dialer.
    }
    // Permission refused: open the dialer with the number (one tap to call).
    // Started directly (ACTION_DIAL): Linking.openURL("tel:") is blocked on
    // Android 11+ unless the app declares a "tel" query, so it did nothing
    // on the real phone (2026-12-03).
    try {
      void IntentLauncher.startActivityAsync("android.intent.action.DIAL", { data: `tel:${tel}` }).catch(() => undefined);
      return "dialer";
    } catch {
      // Fall through to Linking.
    }
  }

  try {
    await Linking.openURL(`tel:${tel}`);
    return "dialer";
  } catch {
    return "none";
  }
}

/** The number to call: the guardian first; after escalation, the first emergency contact with a number. */
export function numberToCall(
  numbers: { guardianPhone: string | null; contacts: { phone: string | null }[] } | null,
  escalated: boolean,
): string | null {
  if (!numbers) return null;
  const contact = numbers.contacts.find((item) => item.phone)?.phone ?? null;
  return escalated ? contact ?? numbers.guardianPhone : numbers.guardianPhone ?? contact;
}
