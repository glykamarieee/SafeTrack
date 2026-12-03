import { supabase } from "../lib/supabase";

/**
 * Emergency contacts and the guardian's own phone number (panel comments,
 * 2026-12-03). An SOS that stays unacknowledged for 10 re-alerts escalates to
 * these contacts (push for those with a SafeTrack account; the child's device
 * auto-dials the first number) and to the admin dashboard. The child's device
 * auto-dials the guardian's number right after an SOS.
 * Database: supabase/migrations/20261203_sos_escalation_autodial.sql.
 */
export type EmergencyContact = {
  id: string;
  fullName: string;
  phoneNumber: string | null;
  relationship: string | null;
  priority: number;
  hasSafeTrackAccount: boolean;
  safeTrackEmail: string | null;
};

function fail(error: { message?: string } | null, fallback: string): never {
  throw new Error(error?.message || fallback);
}

/** Phone numbers as the database stores them: digits with an optional leading +. */
export function normalizePhone(value: string): string {
  return value.replace(/[\s\-()]/g, "");
}

export function phoneProblem(value: string): string | null {
  const phone = normalizePhone(value);
  if (!phone) return null;
  return /^\+?[0-9]{7,15}$/.test(phone) ? null : "Enter a valid phone number, for example 09171234567 or +639171234567.";
}

export async function listEmergencyContacts(childId: string): Promise<EmergencyContact[]> {
  const { data, error } = await supabase.rpc("list_my_child_emergency_contacts", { p_child_id: childId });
  if (error) fail(error, "Unable to load emergency contacts.");
  return (data ?? []) as EmergencyContact[];
}

export async function addEmergencyContact(input: {
  childId: string;
  fullName: string;
  phoneNumber?: string;
  relationship?: string;
  safeTrackEmail?: string;
}): Promise<{ id: string; hasSafeTrackAccount: boolean }> {
  const { data, error } = await supabase.rpc("add_my_child_emergency_contact", {
    p_child_id: input.childId,
    p_full_name: input.fullName.trim(),
    p_phone_number: input.phoneNumber ? normalizePhone(input.phoneNumber) : null,
    p_relationship: input.relationship?.trim() || null,
    p_safetrack_email: input.safeTrackEmail?.trim().toLowerCase() || null,
  });
  if (error) fail(error, "Unable to add the contact.");
  return data as { id: string; hasSafeTrackAccount: boolean };
}

export async function removeEmergencyContact(contactId: string): Promise<void> {
  const { error } = await supabase.rpc("remove_my_child_emergency_contact", { p_contact_id: contactId });
  if (error) fail(error, "Unable to remove the contact.");
}

export async function setMyPhoneNumber(phoneNumber: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("set_my_phone_number", {
    p_phone_number: normalizePhone(phoneNumber) || null,
  });
  if (error) fail(error, "Unable to save your phone number.");
  return (data as { phoneNumber: string | null } | null)?.phoneNumber ?? null;
}
