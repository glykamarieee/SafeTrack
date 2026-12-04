/**
 * Integration testing after the final oral defense (2026-12-03): Tap-and-Shake
 * SOS Confirmation and Re-Alert Module to Administrator Dashboard Module. An
 * escalated SOS appears for the administrator and leaves the list once the
 * guardian acknowledges it.
 */
import { supabase } from "../../lib/supabase";
import { addEmergencyContact } from "../../services/emergencyContactsService";
import { fetchEscalatedSos } from "../../services/adminRecordsService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";
import { CHILD, childPhoneSos, cleanUp } from "./revisionHelpers";

jest.setTimeout(180_000);

beforeAll(() => signInAs(accounts.guardianWithChild));
afterAll(async () => { await cleanUp(); await signOutLocally(); });

test("INT-052: Show an escalated SOS on the administrator dashboard until it is acknowledged", async () => {
  await addEmergencyContact({ childId: CHILD, fullName: "UT Lola Contact", relationship: "Lola", phoneNumber: "09181112222" });
  const id = await childPhoneSos(10);

  await signInAs(accounts.admin);
  const listed = (await fetchEscalatedSos()).find((s) => s.id === id);
  expect(listed).toBeTruthy();
  expect(listed!.realertCount).toBeGreaterThanOrEqual(10);
  expect(listed!.contacts.map((c) => c.name)).toContain("UT Lola Contact");

  await signInAs(accounts.guardianWithChild);
  expect((await supabase.rpc("acknowledge_my_sos_alert", { p_alert_id: id })).error).toBeNull();

  await signInAs(accounts.admin);
  expect((await fetchEscalatedSos()).some((s) => s.id === id)).toBe(false);
  recordActual(MODULE, "INT-052", `The administrator saw the escalated SOS of ${listed!.childName} (${listed!.realertCount} re-alerts, contact UT Lola Contact); after the guardian acknowledged it, it left the escalated list.`);
});
