/**
 * Integration testing of the follow-up fixes (2026-12-05): Tap-and-Shake SOS
 * Confirmation and Re-Alert Module to Administrator Dashboard Module. The
 * automatic call that the child phone places is recorded with the SOS and can
 * be reviewed by the primary Guardian and the Administrator.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";

import { supabase } from "../../lib/supabase";
import { recordChildPhoneCallAttempt } from "../../services/childMobileService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";
import { childPhoneSos, cleanUp } from "./revisionHelpers";

jest.setTimeout(180_000);

beforeAll(() => signInAs(accounts.guardianWithChild));
afterAll(async () => { await cleanUp(); await signOutLocally(); });

test("INT-056: Record the child phone's automatic call and review it", async () => {
  const id = await childPhoneSos();
  await AsyncStorage.setItem("safetrack.childPhone", JSON.stringify(accounts.childPhone));
  await recordChildPhoneCallAttempt({ sosId: id, number: "09171234567", target: "guardian", outcome: "placed" });

  const forGuardian = await supabase.from("sos_call_attempts").select("number_dialed, outcome").eq("sos_alert_id", id);
  expect(forGuardian.data).toEqual([{ number_dialed: "09171234567", outcome: "placed" }]);

  await signInAs(accounts.admin);
  const forAdmin = await supabase.from("sos_call_attempts").select("number_dialed, outcome, target").eq("sos_alert_id", id);
  expect(forAdmin.data).toEqual([{ number_dialed: "09171234567", outcome: "placed", target: "guardian" }]);
  await signInAs(accounts.guardianWithChild);
  recordActual(MODULE, "INT-056", "The child phone's call to the guardian (09171234567, placed) was recorded with the SOS and read back by the primary Guardian and the Administrator.");
});
