/**
 * Integration testing after the final oral defense (2026-12-03): Tap-and-Shake
 * SOS Confirmation and Re-Alert Module to Notification Delivery Module. An SOS
 * nobody acknowledges is escalated after 10 re-alerts, and the push goes to the
 * secondary guardian who has a SafeTrack account (the test guardian without
 * children) and to the phone-only contact's device call list.
 */
import { supabase } from "../../lib/supabase";
import { addEmergencyContact } from "../../services/emergencyContactsService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";
import { CHILD, TOKEN, childPhoneSos, cleanUp, phone } from "./revisionHelpers";

jest.setTimeout(180_000);

beforeAll(() => signInAs(accounts.guardianWithChild));
afterAll(async () => { await cleanUp(); await signOutLocally(); });

test("INT-050: Escalate an unanswered SOS to the secondary guardian", async () => {
  const second = await addEmergencyContact({ childId: CHILD, fullName: "UT Second Guardian", relationship: "Father", safeTrackEmail: accounts.guardianNoChild.email });
  expect(second.hasSafeTrackAccount).toBe(true);
  await addEmergencyContact({ childId: CHILD, fullName: "UT Lola Contact", relationship: "Lola", phoneNumber: "09181112222" });

  const id = await childPhoneSos(9);
  let { data: row } = await supabase.from("sos_alerts").select("realert_count, escalated_at").eq("id", id).single();
  expect(row!.escalated_at).toBeNull();           // 9 re-alerts: not yet
  const r = await phone.rpc("realert_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN, p_sos_id: id });
  expect(r.error).toBeNull();                      // the 10th re-alert
  const after = await supabase.from("sos_alerts").select("realert_count, escalated_at, escalated_to").eq("id", id).single();
  row = after.data;
  expect(row!.escalated_at).not.toBeNull();
  const to = row!.escalated_to as { name: string; phone: string | null; pushed: boolean }[];
  expect(to.find((c) => c.name === "UT Second Guardian")?.pushed).toBe(true);
  expect(to.find((c) => c.name === "UT Lola Contact")?.pushed).toBe(false);
  recordActual(MODULE, "INT-050", `Not escalated after 9 re-alerts; escalated at the 10th. escalated_to: ${to.map((c) => `${c.name} (${c.pushed ? "push sent" : `call ${c.phone}`})`).join(", ")}.`);
});
