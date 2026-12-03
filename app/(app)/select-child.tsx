import { Pressable, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";

import { Screen } from "../../components/ui/Screen";
import { Button } from "../../components/ui/Button";
import { Notice } from "../../components/ui/Notice";
import { Text } from "../../components/ui/Text";
import { colorFor, initialsOf } from "../../components/location/mapTypes";
import { useSelectedChild } from "../../hooks/useSelectedChild";
import { FREE_CHILD_LIMIT, canAddChild, openAddChild } from "../../lib/childPlan";
import { useSosStore } from "../../store/sosStore";
import { makeStyles, useTheme } from "../../theme/ThemeProvider";
import { radius, space } from "../../theme/tokens";

const SOURCE: Record<string, string> = {
  smartwatch: "Smartwatch",
  mobile: "Child phone",
  both: "Smartwatch + child phone",
};

/**
 * Select Child to Monitor (1:1 monitoring, chairman's comment 2026-12-03).
 * The one page where a guardian with several children chooses which child to
 * monitor. After choosing, the dashboard, live location, safe zones, SOS
 * alerts, notifications, AI notices and activity history all show only that
 * child, until another child is chosen here. Opened from Profile and from the
 * "Monitoring · Change" bar on every screen.
 */
export default function SelectChildScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const router = useRouter();
  const { child, children, select } = useSelectedChild();
  const activeAll = useSosStore((state) => state.activeAll);

  const choose = (id: string) => {
    select(id);
    router.navigate("/(app)/home");
  };

  return (
    <Screen>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Go back"
        onPress={() => (router.canGoBack() ? router.back() : router.navigate("/(app)/profile"))}
        style={({ pressed }) => [styles.back, pressed && styles.pressed]}
      >
        <Ionicons name="chevron-back" size={20} color={colors.ink} />
        <Text variant="label" weight="700">Back</Text>
      </Pressable>

      <Text variant="legend" tone="primary">Child profiles</Text>
      <Text variant="title" weight="800" style={styles.title}>Select Child to Monitor</Text>
      <Text variant="body" tone="muted">
        Choose the child you want to monitor. The dashboard, live location, safe zones, SOS alerts, notifications and
        activity history will show only this child until you choose another one here.
      </Text>

      <View style={styles.list} accessibilityRole="radiogroup">
        {children.map((item) => {
          const selected = item.id === child?.id;
          const sos = activeAll.some((alert) => alert.childId === item.id);
          return (
            <View key={item.id} style={[styles.card, selected && styles.cardSelected, sos && styles.cardSos]}>
              <Pressable
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${item.fullName}${selected ? ", currently monitored" : ""}${sos ? ", active SOS" : ""}`}
                onPress={() => choose(item.id)}
                style={({ pressed }) => [styles.row, pressed && styles.pressed]}
              >
                <View style={[styles.avatar, { backgroundColor: colorFor(item.fullName) }]}>
                  <Text weight="800" style={styles.avatarText}>{initialsOf(item.fullName)}</Text>
                </View>
                <View style={styles.flex}>
                  <Text variant="heading" weight="800" numberOfLines={1}>{item.fullName}</Text>
                  <Text variant="caption">
                    {item.age} years old · {SOURCE[item.trackingSource] ?? item.trackingSource}
                  </Text>
                  {selected ? (
                    <Text variant="caption" weight="800" tone="primary">Currently monitored</Text>
                  ) : null}
                  {sos ? (
                    <Text variant="caption" weight="800" style={styles.sosText}>Active SOS</Text>
                  ) : null}
                </View>
                <Ionicons
                  name={selected ? "radio-button-on" : "radio-button-off"}
                  size={26}
                  color={selected ? colors.primary : colors.muted}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Manage ${item.fullName}'s devices`}
                onPress={() => router.push({ pathname: "/(app)/edit-child-profile", params: { childId: item.id, section: "tracking" } })}
                style={({ pressed }) => [styles.manage, pressed && styles.pressed]}
              >
                <Ionicons name="watch-outline" size={16} color={colors.primary} />
                <Text variant="caption" weight="800" tone="primary">Manage devices</Text>
              </Pressable>
            </View>
          );
        })}
      </View>

      <Notice tone="info">
        {`Free plan: ${Math.min(children.length, FREE_CHILD_LIMIT)} of ${FREE_CHILD_LIMIT} child profiles used.`}
      </Notice>
      <Button
        label={canAddChild(children.length) ? "Add another child" : "Add child (view plans)"}
        icon="person-add-outline"
        variant="secondary"
        onPress={() => openAddChild(router, children.length)}
      />
    </Screen>
  );
}

const useStyles = makeStyles((c) =>
  StyleSheet.create({
    back: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", paddingVertical: space.sm, marginTop: space.sm },
    pressed: { opacity: 0.75 },
    title: { marginTop: 2, marginBottom: space.xs },
    list: { gap: space.md, marginVertical: space.lg },
    card: { borderRadius: radius.md, borderWidth: 1.5, borderColor: c.rule, backgroundColor: c.surface, overflow: "hidden" },
    cardSelected: { borderColor: c.primary, backgroundColor: c.primaryTint },
    cardSos: { borderColor: c.danger },
    row: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.md },
    avatar: { width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
    avatarText: { color: "#FFFFFF", fontSize: 17 },
    flex: { flex: 1, minWidth: 0, gap: 2 },
    sosText: { color: c.danger },
    manage: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingHorizontal: space.md,
      paddingVertical: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: c.rule,
    },
  }),
);
