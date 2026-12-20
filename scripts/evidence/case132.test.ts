/**
 * CASE-132 evidence (not a test case file): the test watch sends the same saved point twice, as it does when
 * it restarts or reconnects before hearing the server's answer (same recorded time). Counts the saved rows.
 */
import { supabase } from "../../lib/supabase";
import { generateWatchConnectionCode } from "../../services/watchPairingService";
import { accounts } from "../../__tests__/setup/accounts";
import { signInAs, signOutLocally } from "../../__tests__/setup/session";
import { deviceClient, pairWatch } from "../../__tests__/integration/helpers";

const A = accounts as any;
afterAll(signOutLocally);

test("CASE-132 resend of the same point", async () => {
  await signInAs(A.guardianWithChild);
  const device = deviceClient();
  const code = await generateWatchConnectionCode({ watchId: "ST-WATCH-NFEGJ9K6" });
  const w = await pairWatch(device, "ST-WATCH-NFEGJ9K6", code.connectionCode);
  const at = new Date().toISOString();
  const send = () => device.rpc("record_watch_location", {
    p_watch_id: w.watchId, p_device_token: w.deviceToken, p_battery_percent: 80, p_network_type: "wifi", p_device_model: "Integration test watch",
    p_latitude: 10.32646, p_longitude: 123.96523, p_accuracy_meters: 6, p_recorded_at: at,
  });
  const first = await send(); const again = await send();
  console.log("FIRST", JSON.stringify(first.error ?? "ok"), "AGAIN", JSON.stringify(again.error ?? "ok"));
  const { data } = await supabase.from("location_logs").select("id, recorded_at").eq("child_id", w.childId).eq("recorded_at", at);
  console.log("ROWS", at, (data ?? []).length);
});
