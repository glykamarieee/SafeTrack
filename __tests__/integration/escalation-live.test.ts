/**
 * SOS escalation + auto-dial numbers against the LIVE database (migration
 * 20261203_sos_escalation_autodial.sql). Uses the unit-test guardian and its
 * "UT SOS Phone" child phone. Leaves nothing active: the SOS is acknowledged,
 * the contact removed and the guardian's number restored.
 */
import { createClient } from "@supabase/supabase-js";

import { accounts } from "../setup/accounts";
import { readerAs } from "../setup/session";

jest.setTimeout(120_000);

const CHILD = accounts.childPhone.childId;
const TOKEN = accounts.childPhone.deviceToken;
const anon = () =>
  createClient(process.env.EXPO_PUBLIC_SUPABASE_URL!, process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

describe("SOS escalation (live)", () => {
  it("saves the guardian number and contacts, escalates after 10 re-alerts, and gives the device the numbers", async () => {
    const guardian = await readerAs(accounts.guardianWithChild);
    const phone = anon();
    const me = (await guardian.auth.getUser()).data.user!.id;
    const { data: before } = await guardian.from("persons").select("phone_number").eq("id", me).single();
    let contactId: string | null = null;
    let sosId: string | null = null;

    try {
      // Guardian number and validation.
      const saved = await guardian.rpc("set_my_phone_number", { p_phone_number: "0917-123-4567" });
      expect(saved.error).toBeNull();
      expect(saved.data.phoneNumber).toBe("09171234567");
      const bad = await guardian.rpc("set_my_phone_number", { p_phone_number: "call me" });
      expect(bad.error?.hint).toBe("invalid_phone");

      // Contacts and validation.
      const missing = await guardian.rpc("add_my_child_emergency_contact", {
        p_child_id: CHILD, p_full_name: "Nobody", p_safetrack_email: "nobody-here@example.invalid",
      });
      expect(missing.error?.hint).toBe("contact_not_found");
      const added = await guardian.rpc("add_my_child_emergency_contact", {
        p_child_id: CHILD, p_full_name: "UT Escalation Contact", p_phone_number: "09181112222", p_relationship: "Lola",
      });
      expect(added.error).toBeNull();
      contactId = added.data.id;
      const list = await guardian.rpc("list_my_child_emergency_contacts", { p_child_id: CHILD });
      expect(list.data.some((c: { id: string }) => c.id === contactId)).toBe(true);

      // The child phone sends an SOS and reads who to call.
      const sos = await phone.rpc("trigger_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN });
      expect(sos.error).toBeNull();
      sosId = (sos.data?.id ?? sos.data?.sosAlertId ?? sos.data?.alert?.id) as string;
      expect(sosId).toBeTruthy();
      let numbers = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: TOKEN });
      expect(numbers.error).toBeNull();
      expect(numbers.data.guardianPhone).toBe("09171234567");
      expect(numbers.data.contacts.some((c: { phone: string }) => c.phone === "09181112222")).toBe(true);
      expect(numbers.data.activeSos.escalated).toBe(false);

      // 10 re-alerts with no acknowledgement -> escalated.
      for (let i = 0; i < 10; i += 1) {
        const r = await phone.rpc("realert_child_phone_sos", { p_child_id: CHILD, p_device_token: TOKEN, p_sos_id: sosId });
        expect(r.error).toBeNull();
      }
      const { data: row } = await guardian.from("sos_alerts").select("realert_count, escalated_at, escalated_to").eq("id", sosId).single();
      console.log("after 10 re-alerts:", JSON.stringify(row));
      expect(row!.realert_count).toBeGreaterThanOrEqual(10);
      expect(row!.escalated_at).not.toBeNull();
      expect(JSON.stringify(row!.escalated_to)).toContain("UT Escalation Contact");

      numbers = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: TOKEN });
      expect(numbers.data.activeSos.escalated).toBe(true);

      // A wrong device token is refused.
      const refused = await phone.rpc("get_child_phone_emergency_numbers", { p_child_id: CHILD, p_device_token: "wrong" });
      expect(refused.error?.code).toBe("28000");
    } finally {
      if (sosId) await guardian.rpc("acknowledge_my_sos_alert", { p_alert_id: sosId });
      if (contactId) await guardian.rpc("remove_my_child_emergency_contact", { p_contact_id: contactId });
      await guardian.rpc("set_my_phone_number", { p_phone_number: before?.phone_number ?? null });
    }
  });
});
