import { useCallback, useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";

import { Screen } from "../../components/ui/Screen";
import { Surface } from "../../components/ui/Surface";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { Text } from "../../components/ui/Text";
import { showAlert } from "../../lib/platformAlert";
import {
  acknowledgeEscalatedSos,
  listMyEscalatedSos,
  type EscalatedToMe,
} from "../../services/emergencyContactsService";
import { makeStyles, useTheme } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/tokens";

const phTime = (iso: string) =>
  new Date(iso).toLocaleString("en-PH", { timeZone: "Asia/Manila", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/**
 * Escalated SOS (panel comment, 2026-12-05): an SOS that the primary Guardian
 * did not acknowledge after 10 re-alerts, shown to this Guardian because they
 * are the child's secondary authorized guardian (an emergency contact with a
 * SafeTrack account). They can call the primary Guardian, open the last
 * location, and acknowledge the SOS, which stops the re-alerts.
 */
export default function EscalatedSosScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const [items, setItems] = useState<EscalatedToMe[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      setItems(await listMyEscalatedSos());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load escalated SOS alerts.");
    }
  }, []);

  useFocusEffect(useCallback(() => void load(), [load]));
  useEffect(() => {
    const timer = setInterval(() => void load(), 20_000);
    return () => clearInterval(timer);
  }, [load]);

  const acknowledge = async (item: EscalatedToMe) => {
    try {
      setBusy(item.id);
      const result = await acknowledgeEscalatedSos(item.id);
      showAlert(
        result.alreadyHandled ? "Already handled" : "SOS acknowledged",
        result.alreadyHandled
          ? `This SOS is already ${result.status}.`
          : `${item.childName}'s guardian has been told that you are handling the SOS.`,
      );
      await load();
    } catch (reason) {
      showAlert("Unable to acknowledge SOS", reason instanceof Error ? reason.message : "Please try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back to Home"
        onPress={() => router.navigate("/(app)/home")}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
      >
        <Ionicons name="chevron-back" size={20} color={colors.ink} />
        <Text variant="label" weight="700">Home</Text>
      </Pressable>
      <Text variant="legend" tone="danger">Emergency contact</Text>
      <Text variant="title" weight="800" style={styles.title}>Escalated SOS</Text>
      <Text variant="body" tone="muted">
        These SOS alerts were not acknowledged by the child's guardian after 10 re-alerts. You are listed as their
        emergency contact.
      </Text>

      {error ? <Notice tone="error" title="Could not load">{error}</Notice> : null}
      {items && !items.length ? (
        <Notice tone="info" title="No escalated SOS">Nothing needs your attention right now.</Notice>
      ) : null}

      {(items ?? []).map((item) => (
        <Surface key={item.id} tone="card" style={styles.card}>
          <View style={styles.head}>
            <Ionicons name="warning" size={22} color={colors.danger} />
            <Text variant="heading" weight="800" style={styles.flex}>
              {item.childName} needs help
            </Text>
          </View>
          <Text variant="body">SOS {phTime(item.triggeredAt)} · escalated {phTime(item.escalatedAt)} · {item.realertCount} re-alerts</Text>
          <Text variant="body">
            Guardian: {item.guardianName ?? "Unknown"}
            {item.guardianPhone ? ` · ${item.guardianPhone}` : " · no number saved"}
          </Text>
          {item.latitude != null && item.longitude != null ? (
            <Text variant="caption" tone="muted">
              Last location: {Number(item.latitude).toFixed(5)}, {Number(item.longitude).toFixed(5)}
            </Text>
          ) : null}
          <View style={styles.actions}>
            {item.guardianPhone ? (
              <Button label="Call guardian" icon="call-outline" variant="secondary"
                onPress={() => void Linking.openURL(`tel:${item.guardianPhone}`)} />
            ) : null}
            {item.latitude != null && item.longitude != null ? (
              <Button label="Map" icon="map-outline" variant="secondary"
                onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${item.latitude},${item.longitude}`)} />
            ) : null}
          </View>
          <Button label={busy === item.id ? "Acknowledging…" : "Acknowledge SOS"} icon="checkmark-circle-outline"
            variant="danger" loading={busy === item.id} disabled={busy !== null} onPress={() => void acknowledge(item)} block />
        </Surface>
      ))}
    </Screen>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    back: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: space.sm, marginTop: space.sm },
    pressed: { opacity: 0.7 },
    title: { marginTop: 2, marginBottom: space.xs },
    card: { marginTop: space.lg, gap: space.sm, borderWidth: 2, borderColor: c.danger, borderRadius: radius.md },
    head: { flexDirection: "row", alignItems: "center", gap: space.sm },
    flex: { flex: 1 },
    actions: { flexDirection: "row", gap: space.sm, flexWrap: "wrap" },
  }),
);
