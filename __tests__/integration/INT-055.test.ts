/**
 * Integration testing of the follow-up fixes (2026-12-05): Tap-and-Shake SOS
 * Confirmation and Re-Alert Module to Notification Delivery Module. An SOS the
 * primary Guardian does not acknowledge is escalated to the secondary authorized
 * guardian, who sees it in Escalated SOS and acknowledges it; the primary
 * Guardian then sees who acknowledged it and nothing stays escalated.
 */
import { supabase } from "../../lib/supabase";
import {
  acknowledgeEscalatedSos,
  addEmergencyContact,
  listMyEscalatedSos,
} from "../../services/emergencyContactsService";
import { fetchAcknowledgerName } from "../../services/sosService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";
import { CHILD, childPhoneSos, cleanUp } from "./revisionHelpers";

jest.setTimeout(240_000);

beforeAll(() => signInAs(accounts.guardianWithChild));
afterAll(async () => { await cleanUp(); await signOutLocally(); });

test("INT-055: Escalated SOS is acknowledged by the secondary authorized guardian", async () => {
  await addEmergencyContact({ childId: CHILD, fullName: "UT Second Guardian", relationship: "Father", safeTrackEmail: accounts.guardianNoChild.email });
  const id = await childPhoneSos(10);

  await signInAs(accounts.guardianNoChild);
  const seen = (await listMyEscalatedSos()).find((s) => s.id === id);
  expect(seen).toBeTruthy();
  expect((await acknowledgeEscalatedSos(id)).alreadyHandled).toBe(false);

  await signInAs(accounts.guardianWithChild);
  const { data: row } = await supabase.from("sos_alerts").select("status").eq("id", id).single();
  expect(row!.status).toBe("acknowledged");
  const by = await fetchAcknowledgerName(id);
  expect(by).toBeTruthy();
  recordActual(MODULE, "INT-055", `The SOS of ${seen!.childName} escalated at ${seen!.realertCount} re-alerts reached the secondary guardian's Escalated SOS; they acknowledged it, the SOS became Acknowledged and the primary Guardian sees "Acknowledged by ${by}".`);
});
