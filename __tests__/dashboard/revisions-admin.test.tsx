/**
 * Unit testing after the final oral defense (panel comment, 2026-12-03),
 * Administrator Dashboard Module, View Escalated SOS (CASE-402). Live database:
 * the test child phone (UT Child Two) sends an SOS that nobody acknowledges for
 * 10 re-alerts; the administrator's Home then shows it in the red escalated
 * panel. The SOS is acknowledged and the contact removed at the end.
 */
import { createClient } from "@supabase/supabase-js";
import { render, screen, waitFor } from "@testing-library/react-native";

import { AdminHome } from "../../components/dashboard/AdminHome";
import { supabase } from "../../lib/supabase";
import { addEmergencyContact, listEmergencyContacts, removeEmergencyContact } from "../../services/emergencyContactsService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";

jest.setTimeout(180_000);

const CHILD = accounts.childPhone.childId;
const TOKEN = accounts.childPhone.deviceToken;
const phone = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
let sosId = "";

beforeAll(async () => {
  await signInAs(accounts.guardianWithChild);
  await addEmergencyContact({ childId: CHILD, fullName: "UT Lola Contact", relationship: "Lola", phoneNumber: "09181112222" });
});

afterAll(async () => {
  await signInAs(accounts.guardianWithChild);
  if (sosId) await supabase.rpc("acknowledge_my_sos_alert", { p_alert_id: sosId });
  for (const c of await listEmergencyContacts(CHILD)) if (c.fullName.startsWith("UT ")) await removeEmergencyContact(c.id);
  await signOutLocally();
});

describe("Administrator: escalated SOS", () => {
  test("CASE-402: An SOS is escalated and the administrator opens the dashboard", async () => {
    const sos = await phone.rpc("trigger_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN });
    expect(sos.error).toBeNull();
    sosId = String(sos.data?.id ?? sos.data?.sosAlertId ?? sos.data?.alert?.id);
    for (let i = 0; i < 10; i += 1) {
      expect((await phone.rpc("realert_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN, p_sos_id: sosId })).error).toBeNull();
    }

    await signInAs(accounts.admin);
    await render(<AdminHome />);
    await waitFor(() => screen.getByText(/escalated SOS (needs|need) follow-up/), { timeout: 60_000 });
    screen.getByText("The guardian did not acknowledge after 10 re-alerts. The emergency contacts were alerted.");
    screen.getAllByText("UT Child Two");
    screen.getAllByText(/Contacts: .*UT Lola Contact \(09181112222\)/);
    const title = screen.getByText(/escalated SOS (needs|need) follow-up/).props.children;
    recordActual("admin", "CASE-402", `The red panel "${[].concat(title).join("")}" listed UT Child Two (10 re-alerts) with the guardian and the contact UT Lola Contact (09181112222).`);
  });
});
