import { Linking, Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";

import { Screen } from "../../components/ui/Screen";
import { Surface } from "../../components/ui/Surface";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { Text } from "../../components/ui/Text";
import { useSelectedChild } from "../../hooks/useSelectedChild";
import { FREE_CHILD_LIMIT } from "../../lib/childPlan";
import { makeStyles, useTheme } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/tokens";

/**
 * Plans (requirement "Multiple Child Profile Management with Individual Child
 * Monitoring", 2026-12-03). The free plan monitors up to two children; a
 * guardian who needs more sees the upgraded plan here. Online payment is not
 * part of this version, so the upgrade is requested through support.
 */
export default function PlansScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { children } = useSelectedChild();
  const used = children.length;

  const requestUpgrade = () => {
    const subject = encodeURIComponent("SafeTrack plan upgrade request");
    const body = encodeURIComponent(
      `Hello SafeTrack Support,\n\nI would like to upgrade my plan to monitor more than ${FREE_CHILD_LIMIT} children.\n`,
    );
    void Linking.openURL(`mailto:support@safetrack.com?subject=${subject}&body=${body}`);
  };

  return (
    <Screen>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back to Profile"
        onPress={() => router.navigate("/(app)/profile")}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
      >
        <Ionicons name="chevron-back" size={20} color={colors.ink} />
        <Text variant="label" weight="700">Profile</Text>
      </Pressable>

      <Text variant="legend" tone="primary">Child profiles</Text>
      <Text variant="title" weight="800" style={styles.title}>Plans</Text>
      <Text variant="body" tone="muted">
        Each child has their own device, safe zones, history and alerts. Switch between your children from Home or
        Location.
      </Text>

      <Surface tone="card" style={[styles.plan, styles.current]}>
        <View style={styles.planHead}>
          <Text variant="heading" weight="800">Free</Text>
          <View style={styles.badge}>
            <Text variant="caption" weight="800" style={styles.badgeText}>CURRENT PLAN</Text>
          </View>
        </View>
        <Text variant="title" weight="800">₱0</Text>
        <Feature text={`Up to ${FREE_CHILD_LIMIT} child profiles`} />
        <Feature text="Smartwatch and child phone tracking" />
        <Feature text="Safe zones, SOS with re-alerts and escalation, AI notices" />
        <Feature text="Daily activity history" />
        <Text variant="caption" tone="muted" style={styles.usage}>
          {`You are using ${Math.min(used, FREE_CHILD_LIMIT)} of ${FREE_CHILD_LIMIT} child profiles.`}
        </Text>
      </Surface>

      <Surface tone="card" style={styles.plan}>
        <View style={styles.planHead}>
          <Text variant="heading" weight="800">Family Plus</Text>
          <View style={[styles.badge, styles.soon]}>
            <Text variant="caption" weight="800" style={styles.badgeText}>UPGRADE</Text>
          </View>
        </View>
        <Feature text={`More than ${FREE_CHILD_LIMIT} child profiles under one account`} />
        <Feature text="Everything in the Free plan" />
        <Notice tone="info">
          Online subscription is not yet available in this version. Request an upgrade and the SafeTrack team will
          assist you.
        </Notice>
        <Button label="Request upgrade" icon="mail-outline" onPress={requestUpgrade} />
      </Surface>
    </Screen>
  );
}

function Feature({ text }: { text: string }) {
  const styles = useStyles();
  const { colors } = useTheme();
  return (
    <View style={styles.feature}>
      <Ionicons name="checkmark-circle" size={18} color={colors.primary} />
      <Text variant="body" style={styles.flex}>{text}</Text>
    </View>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    back: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: space.sm, marginTop: space.sm },
    pressed: { opacity: 0.7 },
    title: { marginTop: 2, marginBottom: space.xs },
    plan: { marginTop: space.lg, gap: space.sm },
    current: { borderWidth: 2, borderColor: c.primary },
    planHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: c.primary },
    soon: { backgroundColor: c.forest },
    badgeText: { color: "#FFFFFF" },
    feature: { flexDirection: "row", alignItems: "center", gap: space.sm },
    flex: { flex: 1 },
    usage: { marginTop: space.xs },
  }),
);
