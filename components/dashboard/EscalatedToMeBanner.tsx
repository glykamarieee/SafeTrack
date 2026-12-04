import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";

import { Text } from "../ui/Text";
import { listMyEscalatedSos, type EscalatedToMe } from "../../services/emergencyContactsService";
import { makeStyles } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/tokens";

/**
 * Red banner on Home when an SOS of another guardian's child was escalated to
 * this Guardian (secondary authorized guardian). Opens Escalated SOS.
 * Checked on open and every 20 s.
 */
export function EscalatedToMeBanner() {
  const styles = useStyles();
  const router = useRouter();
  const [items, setItems] = useState<EscalatedToMe[]>([]);

  useEffect(() => {
    let alive = true;
    const load = () => void listMyEscalatedSos().then((rows) => alive && setItems(rows)).catch(() => undefined);
    load();
    const timer = setInterval(load, 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!items.length) return null;
  const names = items.map((item) => item.childName).join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Escalated SOS: ${names} needs help. Open escalated SOS`}
      onPress={() => router.push("/(app)/escalated-sos")}
      style={({ pressed }) => [styles.band, pressed && styles.pressed]}
    >
      <Ionicons name="warning" size={20} color="#FFFFFF" />
      <View style={styles.flex}>
        <Text variant="label" weight="800" style={styles.text}>ESCALATED SOS · {names} needs help</Text>
        <Text variant="caption" style={styles.text}>You are an emergency contact. Tap to respond.</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color="#FFFFFF" />
    </Pressable>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    band: { flexDirection: "row", alignItems: "center", gap: space.sm, padding: space.md, borderRadius: radius.sm, backgroundColor: c.danger, marginTop: space.sm },
    pressed: { opacity: 0.8 },
    flex: { flex: 1 },
    text: { color: "#FFFFFF" },
  }),
);
