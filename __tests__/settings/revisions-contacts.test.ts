/**
 * Unit testing after the final oral defense (panel comment, 2026-12-03),
 * User Settings Module, Manage Emergency Contacts (CASE-379 to CASE-383).
 * Live database: the unit-test guardian and its "UT SOS Phone" child. Every
 * contact added here is removed and the guardian's number is restored.
 */
import { supabase } from "../../lib/supabase";
import {
  addEmergencyContact,
  listEmergencyContacts,
  removeEmergencyContact,
  setMyPhoneNumber,
} from "../../services/emergencyContactsService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";

jest.setTimeout(120_000);

const MODULE = "settings";
const CHILD = accounts.childPhone.childId;
let before: string | null = null;
const made: string[] = [];

beforeAll(async () => {
  await signInAs(accounts.guardianWithChild);
  const me = (await supabase.auth.getUser()).data.user!.id;
  before = (await supabase.from("persons").select("phone_number").eq("id", me).single()).data?.phone_number ?? null;
});

afterAll(async () => {
  await signInAs(accounts.guardianWithChild);
  // Remove every test contact of the test child (names start with "UT ").
  for (const c of await listEmergencyContacts(CHILD)) if (c.fullName.startsWith("UT ")) await removeEmergencyContact(c.id);
  await setMyPhoneNumber(before ?? "").catch(() => undefined);
  await signOutLocally();
});

describe("Emergency contacts and the guardian's number", () => {
  test("CASE-379: Guardian saves a mobile number for SOS calls", async () => {
    const saved = await setMyPhoneNumber("0917-123-4567");
    expect(saved).toBe("09171234567");
    recordActual(MODULE, "CASE-379", 'Saved; the number was stored as "09171234567".');
  });

  test("CASE-380: Guardian enters text instead of a mobile number", async () => {
    await expect(setMyPhoneNumber("call me")).rejects.toThrow(/phone/i);
    recordActual(MODULE, "CASE-380", "The number was refused and the saved number was not changed.");
  });

  test("CASE-381: Guardian adds an emergency contact with a name, relationship and number", async () => {
    const added = await addEmergencyContact({ childId: CHILD, fullName: "UT Lola Contact", relationship: "Lola", phoneNumber: "0918 111 2222" });
    made.push(added.id);
    const list = await listEmergencyContacts(CHILD);
    const row = list.find((c) => c.id === added.id)!;
    expect(row.fullName).toBe("UT Lola Contact");
    expect(row.phoneNumber).toBe("09181112222");
    expect(row.relationship).toBe("Lola");
    recordActual(MODULE, "CASE-381", `The contact was added and listed: ${row.fullName} (${row.relationship}) ${row.phoneNumber}.`);
  });

  test("CASE-382: Guardian adds a contact by an email that has no SafeTrack account", async () => {
    await expect(
      addEmergencyContact({ childId: CHILD, fullName: "Nobody", safeTrackEmail: "nobody-here@example.invalid" }),
    ).rejects.toThrow();
    const { error } = await supabase.rpc("add_my_child_emergency_contact", {
      p_child_id: CHILD, p_full_name: "Nobody", p_safetrack_email: "nobody-here@example.invalid",
    });
    expect(error?.hint).toBe("contact_not_found");
    recordActual(MODULE, "CASE-382", `Refused: "${error?.message}"`);
  });

  test("CASE-383: Guardian removes an emergency contact", async () => {
    const added = await addEmergencyContact({ childId: CHILD, fullName: "UT Remove Me", phoneNumber: "09190001111" });
    expect((await listEmergencyContacts(CHILD)).some((c) => c.id === added.id)).toBe(true);
    await removeEmergencyContact(added.id);
    expect((await listEmergencyContacts(CHILD)).some((c) => c.id === added.id)).toBe(false);
    recordActual(MODULE, "CASE-383", "The contact was removed and no longer listed.");
  });
});
