/**
 * Integration testing of the follow-up fixes (2026-12-05): Smartwatch and
 * Mobile Location Tracking Module to AI-Based Anomaly Detection and Geofencing
 * Module. A location sent by a child phone is picked up by the scheduled
 * safety scan for AI review (deployed edge function, every minute): the phone's
 * last_ai_review_at moves past the location time. Read with the service key of
 * ai-service/.env (read-only; never printed).
 */
import fs from "fs";
import path from "path";
import { createClient } from "@supabase/supabase-js";

import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { MODULE } from "./helpers";
import { CHILD, TOKEN, phone } from "./revisionHelpers";

jest.setTimeout(300_000);

const env = fs.readFileSync(path.join(__dirname, "../../ai-service/.env"), "utf8");
const key = env.match(/^SUPABASE_SERVICE_KEY=(.*)$/m)![1].trim().replace(/^"|"$/g, "");
const service = createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, key, { auth: { persistSession: false } });

test("INT-057: Child phone location is reviewed by the AI scan", async () => {
  const sentAt = new Date();
  const sent = await phone.rpc("record_child_phone_location", {
    p_child_id: CHILD, p_device_token: TOKEN, p_latitude: 10.31646, p_longitude: 123.96523, p_accuracy_meters: 8,
  });
  expect(sent.error).toBeNull();

  let reviewedAt: string | null = null;
  for (let i = 0; i < 24 && !reviewedAt; i += 1) {
    await new Promise((r) => setTimeout(r, 10_000));
    const { data } = await service.from("child_mobile_devices").select("last_ai_review_at").eq("child_id", CHILD).eq("is_active", true);
    const t = (data ?? []).map((d) => d.last_ai_review_at).filter(Boolean).sort().pop() as string | undefined;
    if (t && new Date(t) > sentAt) reviewedAt = t;
  }
  expect(reviewedAt).not.toBeNull();
  recordActual(MODULE, "INT-057", `The child phone's location was reviewed by the scheduled AI scan at ${new Date(reviewedAt!).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila" })} (${Math.round((new Date(reviewedAt!).getTime() - sentAt.getTime()) / 1000)} s after it was sent).`);
});
