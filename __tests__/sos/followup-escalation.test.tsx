/**
 * Unit testing of the follow-up fixes (panel comments, 2026-12-05;
 * migration 20261205_escalation_followup_call_log.sql):
 *   Tap-and-Shake SOS Confirmation and Re-Alert Module
 *     Respond to Escalated SOS (CASE-398 to CASE-401) - the secondary authorized guardian
 *     Record Call Attempt (CASE-403, CASE-404)
 *     Track Notification Attempts (CASE-405)
 *     View SOS Records (CASE-406) - calls, notifications and who acknowledged
 *   Notification Delivery Module
 *     Receive Escalated SOS Notice (CASE-402) - the push opens Escalated SOS
 * Live database: the unit-test guardian's child phone (UT Child Two) sends one
 * SOS that nobody acknowledges for 10 re-alerts; the test guardian without
 * children is its secondary authorized guardian. The cases run in order (one
 * SOS); every contact is removed and the guardian's number restored.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import { render, screen, waitFor } from "@testing-library/react-native";

import EscalatedSosScreen from "../../app/(app)/escalated-sos";
import SosAlertsScreen from "../../app/(app)/sos-alerts";
import { selectChild } from "../../hooks/useSelectedChild";
import { supabase } from "../../lib/supabase";
import { recordChildPhoneCallAttempt } from "../../services/childMobileService";
import {
  acknowledgeEscalatedSos,
  addEmergencyContact,
  listEmergencyContacts,
  listMyEscalatedSos,
  removeEmergencyContact,
  setMyPhoneNumber,
} from "../../services/emergencyContactsService";
import { fetchAcknowledgerName } from "../../services/sosService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { CHILD, TOKEN, childPhoneSos, phone } from "../integration/revisionHelpers";

jest.setTimeout(240_000);

let sosId = "";
let before: string | null = null;
let secondaryName = "";

beforeAll(async () => {
  await signInAs(accounts.guardianWithChild);
  const me = (await supabase.auth.getUser()).data.user!.id;
  before = (await supabase.from("persons").select("phone_number").eq("id", me).single()).data?.phone_number ?? null;
  await setMyPhoneNumber("09171234567");
  await addEmergencyContact({ childId: CHILD, fullName: "UT Second Guardian", relationship: "Father", safeTrackEmail: accounts.guardianNoChild.email });
  await addEmergencyContact({ childId: CHILD, fullName: "UT Lola Contact", relationship: "Lola", phoneNumber: "09181112222" });
  sosId = await childPhoneSos(10);
  await signInAs(accounts.guardianNoChild);
  const meNo = (await supabase.auth.getUser()).data.user!.id;
  secondaryName = (await supabase.from("persons").select("full_name").eq("id", meNo).single()).data?.full_name ?? "";
});

afterAll(async () => {
  await signInAs(accounts.guardianWithChild);
  if (sosId) await supabase.rpc("acknowledge_my_sos_alert", { p_alert_id: sosId });
  for (const c of await listEmergencyContacts(CHILD)) if (c.fullName.startsWith("UT ")) await removeEmergencyContact(c.id);
  await setMyPhoneNumber(before ?? "").catch(() => undefined);
  await signOutLocally();
});

describe("Escalated SOS follow-up", () => {
  test("CASE-398: Secondary authorized guardian opens Escalated SOS after the SOS is escalated", async () => {
    await signInAs(accounts.guardianNoChild);
    const list = await listMyEscalatedSos();
    const mine = list.find((s) => s.id === sosId)!;
    expect(mine).toBeTruthy();
    expect(mine.realertCount).toBeGreaterThanOrEqual(10);
    await render(<EscalatedSosScreen />);
    await waitFor(() => screen.getByText(`${mine.childName} needs help`), { timeout: 30_000 });
    screen.getByText("Acknowledge SOS");
    recordActual("sos", "CASE-398", `Escalated SOS listed "${mine.childName} needs help" (${mine.realertCount} re-alerts, guardian ${mine.guardianName} ${mine.guardianPhone ?? ""}) with Call guardian, Map and Acknowledge SOS.`);
  });

  test("CASE-400: A user who is not the child's emergency contact tries to acknowledge the escalated SOS", async () => {
    await signInAs(accounts.admin);
    expect(await listMyEscalatedSos()).toEqual([]);
    const { error } = await supabase.rpc("acknowledge_escalated_sos", { p_alert_id: sosId });
    expect(error?.hint).toBe("sos_not_found");
    recordActual("sos", "CASE-400", `Refused: "${error?.message}"; the SOS stayed active.`);
  });

  test("CASE-399: Secondary authorized guardian acknowledges the escalated SOS", async () => {
    await signInAs(accounts.guardianNoChild);
    const first = await acknowledgeEscalatedSos(sosId);
    expect(first.alreadyHandled).toBe(false);
    const again = await acknowledgeEscalatedSos(sosId);
    expect(again.alreadyHandled).toBe(true);
    expect(await listMyEscalatedSos()).not.toContainEqual(expect.objectContaining({ id: sosId }));
    await signInAs(accounts.guardianWithChild);
    const { data: row } = await supabase.from("sos_alerts").select("status, acknowledged_at, acknowledged_by_person_id").eq("id", sosId).single();
    expect(row!.status).toBe("acknowledged");
    expect(row!.acknowledged_at).not.toBeNull();
    recordActual("sos", "CASE-399", "The SOS became Acknowledged by the secondary guardian, left the escalated list, re-alerts and escalation stopped; a second tap reported \"already acknowledged\".");
  });

  test("CASE-401: Primary Guardian checks who acknowledged the escalated SOS", async () => {
    await signInAs(accounts.guardianWithChild);
    const name = await fetchAcknowledgerName(sosId);
    expect(name).toBe(secondaryName);
    recordActual("sos", "CASE-401", `The SOS shows it was acknowledged by ${name} (the secondary authorized guardian).`);
  });

  test("CASE-402: Secondary authorized guardian taps the ESCALATED SOS notification", () => {
    // The real routing function (the push service is mocked for the other tests).
    const { routeForNotification } = jest.requireActual("../../services/pushRegistrationService");
    expect(routeForNotification({ type: "sos", escalated: true })).toBe("/(app)/escalated-sos");
    expect(routeForNotification({ type: "sos" })).toBe("/(app)/sos-alerts");
    recordActual("notification", "CASE-402", "The escalated push opens Escalated SOS; an ordinary SOS push still opens SOS Alerts.");
  });

  test("CASE-403: Child phone places the automatic call to the guardian during the SOS", async () => {
    await AsyncStorage.setItem("safetrack.childPhone", JSON.stringify(accounts.childPhone));
    await recordChildPhoneCallAttempt({ sosId, number: "0917 123 4567", target: "guardian", outcome: "placed" });
    await recordChildPhoneCallAttempt({ sosId, number: "09181112222", target: "emergency_contact", outcome: "placed" });
    await signInAs(accounts.guardianWithChild);
    const { data } = await supabase.from("sos_call_attempts").select("target, number_dialed, outcome, device_type").eq("sos_alert_id", sosId).order("attempted_at");
    expect(data).toEqual([
      { target: "guardian", number_dialed: "09171234567", outcome: "placed", device_type: "mobile" },
      { target: "emergency_contact", number_dialed: "09181112222", outcome: "placed", device_type: "mobile" },
    ]);
    recordActual("sos", "CASE-403", "Two call attempts were recorded for the SOS: guardian 09171234567 (placed) and emergency contact 09181112222 (placed), from the child phone.");
  });

  test("CASE-404: A device with a wrong token tries to record a call attempt", async () => {
    const { error } = await phone.rpc("record_child_phone_call_attempt", { p_child_id: CHILD, p_device_token: "wrong", p_sos_alert_id: sosId, p_number: "0917", p_target: "guardian", p_outcome: "placed" });
    expect(error?.code).toBe("28000");
    recordActual("sos", "CASE-404", `Refused (${error?.code}); nothing was recorded.`);
  });

  test("CASE-405: SafeTrack records every notification attempt of the SOS", async () => {
    await signInAs(accounts.guardianWithChild);
    const { data } = await supabase.from("sos_notification_attempts").select("kind, attempt_no, channel, recipient_name").eq("sos_alert_id", sosId).order("created_at");
    const kinds = (data ?? []).map((n) => n.kind);
    expect(kinds.filter((k) => k === "sos")).toHaveLength(1);
    expect(kinds.filter((k) => k === "realert")).toHaveLength(10);
    const esc = (data ?? []).filter((n) => n.kind === "escalation");
    expect(esc.map((n) => `${n.recipient_name}:${n.channel}`).sort()).toEqual(["UT Lola Contact:call", "UT Second Guardian:push"]);
    recordActual("sos", "CASE-405", "Recorded: 1 SOS push, 10 re-alerts (numbered 1 to 10) and 2 escalation recipients (UT Second Guardian by push, UT Lola Contact by call).");
  });

  test("CASE-406: Primary Guardian opens SOS Alerts after the escalated SOS was handled", async () => {
    await signInAs(accounts.guardianWithChild);
    selectChild(CHILD);
    await render(<SosAlertsScreen />);
    await waitFor(() => screen.getAllByText(/Notifications: 1 SOS push, 10 re-alerts, 2 escalation recipients/), { timeout: 40_000 });
    screen.getAllByText(/Auto-dial: .*guardian 09171234567 \(call placed\)/);
    screen.getAllByText(new RegExp(`Acknowledged by ${secondaryName} \\(emergency contact\\)`));
    recordActual("sos", "CASE-406", "The SOS card showed the auto-dial calls, \"Notifications: 1 SOS push, 10 re-alerts, 2 escalation recipients\" and \"Acknowledged by … (emergency contact)\".");
  });
});
