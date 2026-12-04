/**
 * Shared steps for the integration cases added after the final oral defense
 * (INT-049 to INT-054, 2026-12-03). The child side is the test child phone of
 * UT Child Two (accounts.childPhone), calling the same database functions as
 * the SafeTrack child app. Every SOS is acknowledged and every test contact
 * ("UT …") removed by `cleanUp`.
 */
import { supabase } from "../../lib/supabase";
import { listEmergencyContacts, removeEmergencyContact } from "../../services/emergencyContactsService";
import { accounts } from "../setup/accounts";
import { signInAs } from "../setup/session";
import { deviceClient } from "./helpers";

export const CHILD = accounts.childPhone.childId;
export const TOKEN = accounts.childPhone.deviceToken;
export const phone = deviceClient();
const made: string[] = [];

/** The child phone sends an SOS; `realerts` re-alerts follow with no acknowledgement. */
export async function childPhoneSos(realerts = 0) {
  const sos = await phone.rpc("trigger_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN });
  if (sos.error) throw sos.error;
  const id = String(sos.data?.id ?? sos.data?.sosAlertId ?? sos.data?.alert?.id);
  made.push(id);
  for (let i = 0; i < realerts; i += 1) {
    const r = await phone.rpc("realert_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN, p_sos_id: id });
    if (r.error) throw r.error;
  }
  return id;
}

export async function cleanUp() {
  await signInAs(accounts.guardianWithChild);
  for (const id of made) await supabase.rpc("acknowledge_my_sos_alert", { p_alert_id: id });
  for (const c of await listEmergencyContacts(CHILD)) if (c.fullName.startsWith("UT ")) await removeEmergencyContact(c.id);
}
