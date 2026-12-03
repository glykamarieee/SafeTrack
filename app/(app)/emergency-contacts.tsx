import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";

import { Screen } from "../../components/ui/Screen";
import { Surface } from "../../components/ui/Surface";
import { Field } from "../../components/ui/Field";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { Text } from "../../components/ui/Text";
import { ChildSwitcher } from "../../components/common/ChildSwitcher";
import { useSelectedChild } from "../../hooks/useSelectedChild";
import { showAlert } from "../../lib/platformAlert";
import {
  addEmergencyContact,
  listEmergencyContacts,
  phoneProblem,
  removeEmergencyContact,
  type EmergencyContact,
} from "../../services/emergencyContactsService";
import { makeStyles, useTheme } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/tokens";

/**
 * Who an unanswered SOS escalates to (panel comment, 2026-12-03). After the
 * first SOS alert and 10 re-alerts with no Acknowledge (about 20 minutes):
 * contacts with a SafeTrack account get the SOS push, the child's device
 * auto-dials the first number, and the admin dashboard shows the SOS.
 */
export default function EmergencyContactsScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { child } = useSelectedChild();

  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [relationship, setRelationship] = useState("");
  const [email, setEmail] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!child?.id) return;
    setLoading(true);
    setError(null);
    try {
      setContacts(await listEmergencyContacts(child.id));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load emergency contacts.");
    } finally {
      setLoading(false);
    }
  }, [child?.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const add = async () => {
    setFormError(null);
    if (!child?.id) return;
    if (name.trim().length < 2) return setFormError("Enter the contact's name.");
    if (!phone.trim() && !email.trim()) return setFormError("Add a phone number, a SafeTrack email, or both.");
    const badPhone = phoneProblem(phone);
    if (badPhone) return setFormError(badPhone);
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) return setFormError("Enter a valid email address.");

    setSaving(true);
    try {
      const result = await addEmergencyContact({
        childId: child.id,
        fullName: name,
        phoneNumber: phone,
        relationship,
        safeTrackEmail: email,
      });
      setName("");
      setPhone("");
      setRelationship("");
      setEmail("");
      showAlert(
        "Contact added",
        result.hasSafeTrackAccount
          ? "They will get the SOS alert in their SafeTrack app if you do not respond."
          : "The child's device will call this number if you do not respond to an SOS.",
      );
      await load();
    } catch (reason) {
      setFormError(reason instanceof Error ? reason.message : "Unable to add the contact.");
    } finally {
      setSaving(false);
    }
  };

  const remove = (contact: EmergencyContact) => {
    showAlert("Remove contact?", `${contact.fullName} will no longer receive escalated SOS alerts.`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: () => {
          void removeEmergencyContact(contact.id)
            .then(load)
            .catch((reason) => showAlert("Unable to remove", reason instanceof Error ? reason.message : "Try again."));
        },
      },
    ]);
  };

  return (
    <Screen refreshing={loading && contacts.length > 0} onRefresh={load}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back to Profile"
        onPress={() => router.navigate("/(app)/profile")}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
      >
        <Ionicons name="chevron-back" size={20} color={colors.ink} />
        <Text variant="label" weight="700">Profile</Text>
      </Pressable>

      <Text variant="legend" tone="primary">SOS escalation</Text>
      <Text variant="title" weight="800" style={styles.title}>Emergency contacts</Text>
      <Text variant="body" tone="muted">
        If no one acknowledges {child?.fullName ? `${child.fullName.split(/\s+/)[0]}'s` : "your child's"} SOS after
        10 re-alerts (about 20 minutes), SafeTrack sends it to these people and to the administrator, and the child's
        device calls the first number.
      </Text>

      <ChildSwitcher style={styles.switcher} />

      <View style={styles.steps}>
        <Step icon="notifications" text="SOS sent to you, then re-alerted every 2 minutes" />
        <Step icon="call" text="The child's device calls your mobile number" />
        <Step icon="people" text="After 10 re-alerts: these contacts and the admin are alerted, and the first number is called" last />
      </View>

      {error ? <Notice tone="error">{error}</Notice> : null}

      <Text variant="legend" style={styles.section}>
        {contacts.length ? `Contacts (${contacts.length}/5)` : "No contacts yet"}
      </Text>
      {contacts.map((contact, index) => (
        <Surface key={contact.id} tone="card" style={styles.contact}>
          <View style={styles.badge}>
            <Text variant="label" weight="800" style={styles.badgeText}>{index + 1}</Text>
          </View>
          <View style={styles.flex}>
            <Text variant="label" weight="800">{contact.fullName}{contact.relationship ? ` · ${contact.relationship}` : ""}</Text>
            {contact.phoneNumber ? <Text variant="caption">Call: {contact.phoneNumber}</Text> : null}
            <Text variant="caption" tone={contact.hasSafeTrackAccount ? "primary" : "muted"}>
              {contact.hasSafeTrackAccount ? `SafeTrack app alert · ${contact.safeTrackEmail ?? ""}` : "Phone call only"}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Remove ${contact.fullName}`}
            onPress={() => remove(contact)}
            hitSlop={8}
            style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
          >
            <Ionicons name="trash-outline" size={20} color={colors.danger} />
          </Pressable>
        </Surface>
      ))}

      {contacts.length < 5 ? (
        <Surface tone="card" style={styles.form}>
          <Text variant="label" weight="800">Add a contact</Text>
          <Field label="Name" icon="person-outline" value={name} onChangeText={setName} placeholder="e.g. Lola Maria" autoCapitalize="words" />
          <Field label="Relationship (optional)" icon="heart-outline" value={relationship} onChangeText={setRelationship} placeholder="e.g. Grandmother, Barangay hotline" />
          <Field label="Phone number" icon="call-outline" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="09171234567" hint="The child's device calls this number." />
          <Field
            label="SafeTrack account email (optional)"
            icon="mail-outline"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
            placeholder="secondary guardian's email"
            hint="If they have a SafeTrack guardian account, they also get the SOS alert in their app."
          />
          {formError ? <Notice tone="error">{formError}</Notice> : null}
          <Button label={saving ? "Adding…" : "Add contact"} icon="person-add-outline" loading={saving} onPress={() => void add()} />
        </Surface>
      ) : null}
    </Screen>
  );
}

function Step({ icon, text, last }: { icon: keyof typeof Ionicons.glyphMap; text: string; last?: boolean }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={[styles.step, !last && styles.stepRule]}>
      <View style={styles.stepIcon}>
        <Ionicons name={icon} size={16} color={colors.primary} />
      </View>
      <Text variant="caption" style={styles.flex}>{text}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    back: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: space.sm, marginTop: space.sm },
    pressed: { opacity: 0.7 },
    title: { marginTop: 2, marginBottom: space.xs },
    switcher: { marginBottom: space.xs },
    steps: { marginTop: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: c.primaryTint, gap: 2 },
    step: { flexDirection: "row", alignItems: "center", gap: space.sm, paddingVertical: 6 },
    stepRule: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.rule },
    stepIcon: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: c.paper },
    section: { marginTop: space.lg, marginBottom: space.sm },
    contact: { flexDirection: "row", alignItems: "center", gap: space.md, marginBottom: space.sm },
    badge: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: c.primary },
    badgeText: { color: "#FFFFFF" },
    flex: { flex: 1, minWidth: 0 },
    remove: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: c.dangerTint },
    form: { gap: space.md, marginTop: space.sm },
  }),
);
