import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { Text } from "../ui/NativeText";
import { colorFor, initialsOf } from "../location/mapTypes";
import { useSelectedChild } from "../../hooks/useSelectedChild";
import { guardianRadius as radius } from "../../constants/guardianDesign";
import { makeStyles } from "../../theme/ThemeProvider";
import { guardianPalette } from "../../theme/legacy";

/**
 * "Monitoring: <child> · Change" (1:1 monitoring, chairman's comment
 * 2026-12-03). Every guardian screen shows only the monitored child; the child
 * is chosen on one page, Select Child to Monitor, which this bar opens. When
 * another child has an active SOS (`alertChildIds`), the bar says so in red,
 * so an emergency of the other child is never missed.
 *
 * Hidden with no child. With one child it shows only on screens that pass
 * `showAdd` (Home, Location), where Change also leads to Add child.
 */
export function ChildSwitcher({
  alertChildIds = [],
  style,
  showAdd = false,
  tone = "light",
}: {
  alertChildIds?: string[];
  style?: StyleProp<ViewStyle>;
  showAdd?: boolean;
  /** "dark" over the map. */
  tone?: "light" | "dark";
}) {
  const styles = useStyles();
  const router = useRouter();
  const { child, children } = useSelectedChild();
  if (!child) return null;
  if (children.length < 2 && !showAdd) return null;

  const dark = tone === "dark";
  const others = children.filter((item) => item.id !== child.id && alertChildIds.includes(item.id));
  const open = () => router.push("/(app)/select-child");

  return (
    <View style={style}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Monitoring ${child.fullName}. Change monitored child`}
        onPress={open}
        style={({ pressed }) => [styles.bar, dark && styles.barDark, pressed && styles.pressed]}
      >
        <View style={[styles.dot, { backgroundColor: colorFor(child.fullName) }]}>
          <Text style={styles.dotText}>{initialsOf(child.fullName)}</Text>
        </View>
        <View style={styles.copy}>
          <Text style={[styles.kicker, dark && styles.kickerDark]}>MONITORING</Text>
          <Text numberOfLines={1} style={[styles.name, dark && styles.textDark]}>
            {child.fullName}
          </Text>
        </View>
        <View style={[styles.change, dark && styles.changeDark]}>
          <Ionicons name="swap-horizontal" size={15} style={[styles.changeIcon, dark && styles.textDark]} />
          <Text style={[styles.changeText, dark && styles.textDark]}>Change</Text>
        </View>
      </Pressable>
      {others.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${others.map((item) => item.fullName).join(", ")} has an active SOS. Open Select Child to Monitor`}
          onPress={open}
          style={({ pressed }) => [styles.alert, pressed && styles.pressed]}
        >
          <Ionicons name="warning" size={15} color="#FFFFFF" />
          <Text numberOfLines={1} style={styles.alertText}>
            {others.map((item) => item.fullName.split(/\s+/)[0]).join(", ")} has an active SOS · tap to switch
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((__c) => {
  const colors = guardianPalette(__c);
  return StyleSheet.create({
    bar: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      marginTop: 12,
      paddingVertical: 8,
      paddingLeft: 8,
      paddingRight: 10,
      borderRadius: radius.pill,
      backgroundColor: colors.white,
      borderWidth: 1,
      borderColor: colors.border,
    },
    barDark: { backgroundColor: "rgba(13,42,30,0.9)", borderColor: "rgba(255,255,255,0.18)", marginTop: 8 },
    pressed: { opacity: 0.78 },
    dot: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" },
    dotText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "800" },
    copy: { flex: 1, minWidth: 0 },
    kicker: { color: colors.primary, fontSize: 9.5, fontWeight: "800", letterSpacing: 1 },
    kickerDark: { color: "#7EE2A8" },
    name: { color: colors.ink, fontSize: 14, fontWeight: "800" },
    textDark: { color: "#FFFFFF" },
    change: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      paddingHorizontal: 12,
      height: 32,
      borderRadius: radius.pill,
      backgroundColor: colors.softMint,
    },
    changeDark: { backgroundColor: "rgba(255,255,255,0.14)" },
    changeIcon: { color: colors.primaryDeep },
    changeText: { color: colors.primaryDeep, fontSize: 12.5, fontWeight: "800" },
    alert: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 6,
      paddingVertical: 7,
      paddingHorizontal: 12,
      borderRadius: radius.pill,
      backgroundColor: colors.danger,
    },
    alertText: { flex: 1, color: "#FFFFFF", fontSize: 12, fontWeight: "800" },
  });
});
