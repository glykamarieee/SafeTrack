import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { Pressable, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { Text } from "../ui/NativeText";
import { colorFor, initialsOf } from "../location/mapTypes";
import { useSelectedChild } from "../../hooks/useSelectedChild";
import { guardianRadius as radius } from "../../constants/guardianDesign";
import { makeStyles } from "../../theme/ThemeProvider";
import { guardianPalette } from "../../theme/legacy";
import { FREE_CHILD_LIMIT, openAddChild } from "../../lib/childPlan";

/**
 * One chip per registered child. The choice is shared by every guardian
 * screen (useSelectedChild), so switching here switches Home, Location,
 * Safety, Safe Zones, Notifications, AI notices and History together.
 * `alertChildIds` marks children with an active SOS.
 *
 * Without `showAdd` the row appears only when there are two or more children.
 * With `showAdd` (Home and Location) it is always shown, ending with an
 * "Add child" chip, so a guardian can register another child and swap between
 * them (panel comment, 2026-12-03).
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
  /** "dark" for chips drawn over the map. */
  tone?: "light" | "dark";
}) {
  const styles = useStyles();
  const router = useRouter();
  const { child, children, select } = useSelectedChild();
  if (children.length === 0) return null;
  if (children.length < 2 && !showAdd) return null;
  const dark = tone === "dark";

  const chips = (
    <>
      {children.map((item) => {
        const selected = item.id === child?.id;
        const alert = alertChildIds.includes(item.id);
        return (
          <Pressable
            key={item.id}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={`${item.fullName}${alert ? ", active SOS" : ""}`}
            onPress={() => select(item.id)}
            style={[
              styles.chip,
              dark && styles.chipDark,
              selected && (dark ? styles.chipSelectedDark : styles.chipSelected),
              alert && styles.chipAlert,
            ]}
          >
            <View style={[styles.dot, { backgroundColor: colorFor(item.fullName) }]}>
              <Text style={styles.dotText}>{initialsOf(item.fullName)}</Text>
            </View>
            <Text
              numberOfLines={1}
              style={[
                styles.text,
                dark && styles.textDark,
                selected && (dark ? styles.textSelectedDark : styles.textSelected),
                alert && styles.textAlert,
              ]}
            >
              {item.fullName}
            </Text>
            {alert ? <View style={styles.alertDot} /> : null}
          </Pressable>
        );
      })}
      {showAdd ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={children.length >= FREE_CHILD_LIMIT ? "Register another child, free plan limit reached" : "Register another child"}
          onPress={() => openAddChild(router, children.length)}
          style={({ pressed }) => [styles.chip, styles.addChip, dark && styles.addChipDark, pressed && styles.pressed]}
        >
          <Ionicons name="add" size={18} style={[styles.addIcon, dark && styles.textDark]} />
          <Text style={[styles.text, styles.addText, dark && styles.textDark]}>Add child</Text>
        </Pressable>
      ) : null}
    </>
  );

  // Over the map: one row that scrolls sideways, so the chips never cover the child.
  if (dark) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={style}
        contentContainerStyle={styles.scrollRow}
        accessibilityRole="tablist"
        accessibilityLabel="Choose a child"
      >
        {chips}
      </ScrollView>
    );
  }

  return (
    <View style={[styles.row, style]} accessibilityRole="tablist" accessibilityLabel="Choose a child">
      {chips}
    </View>
  );
}

const useStyles = makeStyles((__c) => {
  const colors = guardianPalette(__c);
  return StyleSheet.create({
    row: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
    scrollRow: { flexDirection: "row", gap: 8, paddingRight: 8 },
    chip: {
      maxWidth: 200,
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      paddingLeft: 4,
      paddingRight: 12,
      height: 36,
      borderRadius: radius.pill,
      backgroundColor: colors.white,
      borderWidth: 1,
      borderColor: colors.border,
    },
    chipDark: { backgroundColor: "rgba(13,42,30,0.88)", borderColor: "rgba(255,255,255,0.18)" },
    chipSelected: { borderColor: colors.primary, backgroundColor: colors.softMint },
    chipSelectedDark: { borderColor: "#3DDC84", backgroundColor: "#15803D" },
    chipAlert: { borderColor: colors.danger },
    addChip: { paddingLeft: 10, borderStyle: "dashed", borderColor: colors.primary },
    addChipDark: { backgroundColor: "rgba(13,42,30,0.88)", borderColor: "#3DDC84" },
    addIcon: { color: colors.primaryDeep },
    addText: { color: colors.primaryDeep },
    pressed: { opacity: 0.75 },
    dot: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
    dotText: { color: "#FFFFFF", fontSize: 10.5, fontWeight: "800" },
    text: { flexShrink: 1, color: colors.ink, fontSize: 12.5, fontWeight: "700" },
    textDark: { color: "#FFFFFF" },
    textSelected: { color: colors.primaryDeep },
    textSelectedDark: { color: "#FFFFFF" },
    textAlert: { color: colors.danger },
    alertDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger },
  });
});
