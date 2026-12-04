import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { Text } from "../../components/ui/NativeText";
import { PullRefresh } from "../../components/ui/PullRefresh";
import { HoldRing } from "../../components/ui/HoldRing";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";

import { useChildMobileStore } from "../../store/childMobileStore";
import { playSound } from "../../lib/sounds";
import { autoDial, numberToCall } from "../../lib/autoDial";
import {
  getChildPhoneEmergencyNumbers,
  recordChildPhoneCallAttempt,
  type CallOutcome,
  type EmergencyNumbers,
} from "../../services/childMobileService";
import {
  childColors as colors,
  childRadius as radius,
  childSpacing as spacing,
} from "../../constants/childDesign";

import { makeStyles, useTheme } from "../../theme/ThemeProvider";
import { childPalette } from "../../theme/legacy";

const COUNTDOWN_SECONDS = 5;
const REALERT_INTERVAL_MS = 60_000;

function formatTime(value?: string | null) {
  if (!value) return "just now";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "just now";
  return date.toLocaleString("en-PH", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export default function ChildSosScreen() {
  const styles = useStyles();
  const { colors: theme } = useTheme();
  const colors = childPalette(theme);

  const activeSos = useChildMobileStore((state) => state.activeSos);
  const isLoading = useChildMobileStore((state) => state.isLoading);
  const triggerSos = useChildMobileStore((state) => state.triggerSos);
  const refreshActiveSos = useChildMobileStore((state) => state.refreshActiveSos);
  const recordRealert = useChildMobileStore((state) => state.recordRealert);

  const [countdown, setCountdown] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const countdownRef = useRef<number | null>(null);
  // Auto-dial (chairman's comment): who was called for which SOS, so each
  // call happens once: the guardian after sending, the first emergency contact
  // after escalation.
  const [numbers, setNumbers] = useState<EmergencyNumbers | null>(null);
  const [callNote, setCallNote] = useState<string | null>(null);
  const dialed = useRef<{ sosId: string | null; guardian: boolean; escalation: boolean }>({ sosId: null, guardian: false, escalation: false });

  const callFor = useCallback(async (escalated: boolean) => {
    try {
      const latest = await getChildPhoneEmergencyNumbers();
      setNumbers(latest);
      const target = numberToCall(latest, escalated);
      // Record each call attempt (who, number, outcome) for the SOS.
      const record = (outcome: CallOutcome, toContact: boolean) =>
        void recordChildPhoneCallAttempt({
          sosId: latest.activeSos?.id ?? null,
          number: target,
          target: toContact ? "emergency_contact" : "guardian",
          outcome,
        }).catch(() => undefined);
      if (!target) {
        record("no_number", escalated);
        setCallNote(escalated ? "No emergency contact number is saved." : "Your guardian has not saved a phone number yet.");
        return;
      }
      const toContact = target !== latest.guardianPhone;
      const name = toContact
        ? latest.contacts.find((item) => item.phone === target)?.name ?? "your emergency contact"
        : latest.guardianName ?? "your guardian";
      const how = await autoDial(target);
      record(how === "calling" ? "placed" : how === "dialer" ? "dialer_opened" : "failed", toContact);
      setCallNote(how === "calling" ? `Calling ${name}…` : how === "dialer" ? `Tap call to reach ${name}.` : null);
    } catch {
      setCallNote(null);
    }
  }, []);

  useEffect(() => {
    countdownRef.current = countdown;
  }, [countdown]);

  const cancelCountdown = useCallback(
    (showAlert = true) => {
      if (countdownRef.current === null || sending) return;
      setCountdown(null);
      playSound("cancel");
      if (showAlert) {
        Alert.alert("SOS Cancelled", "The SOS request was cancelled.");
      }
    },
    [sending]
  );

  const sendSos = useCallback(async () => {
    if (sending) return;
    try {
      setSending(true);
      await triggerSos();
      playSound("sosSent");
      Alert.alert("SOS Sent", "Your Guardian has received the emergency alert. SafeTrack is calling them now.");
      // Call the guardian right away (auto-dial).
      dialed.current = { sosId: null, guardian: true, escalation: false };
      void callFor(false);
    } catch (error) {
      playSound("error");
      Alert.alert(
        "SOS Failed",
        error instanceof Error ? error.message : "Unable to send SOS."
      );
    } finally {
      setSending(false);
    }
  }, [sending, triggerSos, callFor]);

  // A tick for each second of the countdown.
  useEffect(() => {
    if (countdown !== null && countdown > 0) playSound("tick");
  }, [countdown]);

  // The SOS stopped being active (the guardian acknowledged it): a cheerful
  // "done" sound on the child's phone. refreshActiveSos keeps only active ones.
  const lastStatus = useRef(activeSos?.status);
  useEffect(() => {
    if (lastStatus.current === "active" && activeSos?.status !== "active") playSound("success");
    lastStatus.current = activeSos?.status;
  }, [activeSos?.status]);

  useEffect(() => {
    if (countdown === null) return;
    const timer = setTimeout(() => {
      if (countdown <= 1) {
        setCountdown(null);
        void sendSos();
        return;
      }
      setCountdown(countdown - 1);
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown, sendSos]);

  useEffect(() => {
    void refreshActiveSos();
    const timer = setInterval(() => {
      void refreshActiveSos();
    }, 15000);
    return () => clearInterval(timer);
  }, [refreshActiveSos]);

  useEffect(() => {
    if (!activeSos || activeSos.status !== "active") return;
    const timer = setInterval(() => {
      void recordRealert(activeSos.id);
    }, REALERT_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [activeSos, recordRealert]);

  // While the SOS stays active, check every 20 s whether it was escalated
  // (10 re-alerts with no answer); then call the first emergency contact once.
  useEffect(() => {
    if (!activeSos || activeSos.status !== "active") return;
    if (dialed.current.sosId !== activeSos.id) {
      dialed.current = { sosId: activeSos.id, guardian: dialed.current.guardian, escalation: false };
    }
    const check = async () => {
      try {
        const latest = await getChildPhoneEmergencyNumbers();
        setNumbers(latest);
        if (latest.activeSos?.escalated && !dialed.current.escalation) {
          dialed.current.escalation = true;
          void callFor(true);
        }
      } catch {
        // Next check.
      }
    };
    void check();
    const timer = setInterval(() => void check(), 20_000);
    return () => clearInterval(timer);
  }, [activeSos?.id, activeSos?.status, callFor]);

  const beginCountdown = () => {
    if (
      activeSos?.status === "active" ||
      sending ||
      isLoading ||
      countdownRef.current !== null
    ) {
      return;
    }
    setCountdown(COUNTDOWN_SECONDS);
  };

  const sosActive = activeSos?.status === "active";
  const isCounting = countdown !== null;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "left", "right"]}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        refreshControl={<PullRefresh onRefresh={refreshActiveSos} />}
      >
        <Text style={styles.eyebrow}>EMERGENCY HELP</Text>
        <Text style={styles.title}>{sosActive ? "Help request sent" : "SOS"}</Text>
        <Text style={styles.subtitle}>
          {sosActive
            ? "Your Guardian has been notified. Keep this screen open if you can."
            : "Press and keep holding the SOS control until the countdown reaches zero."}
        </Text>

        {sosActive ? (
          <View style={styles.activeStage}>
            <View style={styles.activeIcon}>
              <Ionicons name="warning" size={38} color={colors.white} />
            </View>
            <Text style={styles.activeKicker}>SOS ACTIVE</Text>
            <Text style={styles.activeTitle}>Guardian notified</Text>
            <Text style={styles.activeBody}>
              SafeTrack will continue its configured re-alert process while this SOS remains active.
            </Text>

            {callNote || numbers?.activeSos?.escalated ? (
              <Text style={styles.activeBody}>
                {numbers?.activeSos?.escalated ? "No answer yet, so your emergency contacts were alerted. " : ""}
                {callNote ?? ""}
              </Text>
            ) : null}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Call my guardian"
              onPress={() => void callFor(Boolean(numbers?.activeSos?.escalated))}
              style={({ pressed }) => [styles.callButton, pressed && styles.pressed]}
            >
              <Ionicons name="call" size={18} color={colors.dangerDeep} />
              <Text style={styles.callText}>{numbers?.activeSos?.escalated ? "Call emergency contact" : "Call my guardian"}</Text>
            </Pressable>

            <View style={styles.activeFacts}>
              <Fact label="SENT" value={formatTime(activeSos?.triggeredAt)} />
              <View style={styles.activeDivider} />
              <Fact label="RE-ALERTS" value={String(activeSos?.realertCount ?? 0)} />
            </View>
          </View>
        ) : (
          <View style={styles.sosStage}>
            <Text style={styles.stageKicker}>{isCounting ? "KEEP HOLDING" : "READY WHEN NEEDED"}</Text>

            <HoldRing
              running={isCounting}
              durationMs={COUNTDOWN_SECONDS * 1000}
              color={theme.danger}
              trackColor={theme.dangerTint}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hold to send SOS alert"
                accessibilityHint="Keep holding for 5 seconds. Lift your finger to stop."
                onPressIn={beginCountdown}
                onPressOut={() => {
                  if (countdownRef.current !== null) cancelCountdown(false);
                }}
                style={({ pressed }) => [styles.holdButton, isCounting && styles.holdButtonCounting, pressed && styles.holdButtonPressed]}
              >
                {sending ? (
                  <ActivityIndicator color={theme.onDanger} size="large" />
                ) : isCounting ? (
                  <Text style={styles.countdownText}>{countdown}</Text>
                ) : (
                  <>
                    <Text style={styles.sosLabel}>SOS</Text>
                    <Text style={styles.sosHint}>HOLD</Text>
                  </>
                )}
              </Pressable>
            </HoldRing>

            <Text style={styles.holdTitle}>
              {sending ? "Sending SOS..." : isCounting ? `Sending in ${countdown}` : "Press and hold"}
            </Text>
            <Text style={styles.holdHelper}>
              {isCounting
                ? "Keep holding. Lift your finger to stop."
                : "Holding starts a 5-second countdown to help prevent accidental alerts."}
            </Text>

            {isCounting ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => cancelCountdown(true)}
                style={({ pressed }) => [styles.cancelButton, pressed && styles.pressed]}
              >
                <Ionicons name="close" size={19} color={theme.danger} />
                <Text style={styles.cancelText}>Cancel SOS</Text>
              </Pressable>
            ) : null}
          </View>
        )}

        <View style={styles.guidance}>
          <Ionicons name="shield-checkmark-outline" size={20} color={colors.brandDeep} />
          <View style={styles.flex}>
            <Text style={styles.guidanceTitle}>What happens after SOS is sent?</Text>
            <Text style={styles.guidanceText}>
              SafeTrack notifies your Guardian and calls their phone. If no one answers after 10 re-alerts, your emergency contacts and the administrator are alerted and the first contact is called.
            </Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const styles = useStyles();

  return (
    <View style={styles.fact}>
      <Text style={styles.factLabel}>{label}</Text>
      <Text style={styles.factValue}>{value}</Text>
    </View>
  );
}

const useStyles = makeStyles((__c) => {
  const colors = childPalette(__c);
  return StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.canvas },
  content: {
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    paddingHorizontal: spacing.lg,
    paddingTop: 28,
    paddingBottom: 116,
  },
  flex: { flex: 1 },
  eyebrow: { color: colors.danger, fontSize: 10, fontWeight: "900", letterSpacing: 1.4 },
  title: { color: colors.ink, fontSize: 34, fontWeight: "900", letterSpacing: -1, marginTop: 4 },
  subtitle: { color: colors.muted, fontSize: 13.5, lineHeight: 20, marginTop: 7 },
  sosStage: {
    alignItems: "center",
    marginTop: 24,
    paddingVertical: 8,
    gap: 4,
  },
  stageKicker: { color: colors.dangerDeep, fontSize: 10, fontWeight: "900", letterSpacing: 1.4, marginBottom: 14 },
  holdButton: {
    width: 184,
    height: 184,
    borderRadius: 92,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.danger,
    shadowColor: __c.danger,
    shadowOpacity: 0.35,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
  holdButtonCounting: { transform: [{ scale: 0.95 }] },
  holdButtonPressed: { transform: [{ scale: 0.95 }] },
  sosLabel: { color: __c.onDanger, fontSize: 46, fontWeight: "800", letterSpacing: 1 },
  sosHint: { color: __c.onDanger, opacity: 0.85, fontSize: 13, fontWeight: "700", letterSpacing: 2 },
  countdownText: { color: __c.onDanger, fontSize: 72, fontWeight: "800", letterSpacing: -2 },
  holdTitle: { color: colors.ink, fontSize: 22, fontWeight: "900", marginTop: 20 },
  holdHelper: { color: colors.muted, fontSize: 11.5, lineHeight: 17, textAlign: "center", marginTop: 7, maxWidth: 320 },
  cancelButton: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: __c.danger,
    backgroundColor: colors.surface,
    marginTop: 18,
  },
  cancelText: { color: colors.dangerDeep, fontSize: 12.5, fontWeight: "900", marginLeft: 6 },
  activeStage: {
    marginTop: 28,
    padding: 24,
    borderRadius: radius.lg,
    backgroundColor: colors.dangerDeep,
  },
  activeIcon: {
    width: 64,
    height: 64,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.15)",
  },
  activeKicker: { color: "rgba(255,255,255,0.78)", fontSize: 9.5, fontWeight: "900", letterSpacing: 1.2, marginTop: 22 },
  activeTitle: { color: colors.white, fontSize: 26, fontWeight: "900", marginTop: 4 },
  activeBody: { color: "rgba(255,255,255,0.84)", fontSize: 12.5, lineHeight: 19, marginTop: 8 },
  callButton: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 16,
    borderRadius: radius.pill,
    backgroundColor: colors.white,
  },
  callText: { color: colors.dangerDeep, fontSize: 13, fontWeight: "900" },
  activeFacts: {
    flexDirection: "row",
    marginTop: 22,
    paddingTop: 18,
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.2)",
  },
  fact: { flex: 1 },
  factLabel: { color: "rgba(255,255,255,0.62)", fontSize: 9, fontWeight: "900", letterSpacing: 1 },
  factValue: { color: colors.white, fontSize: 12.5, fontWeight: "900", marginTop: 4 },
  activeDivider: { width: 1, backgroundColor: "rgba(255,255,255,0.2)", marginHorizontal: 16 },
  guidance: {
    flexDirection: "row",
    alignItems: "flex-start",
    marginTop: 22,
    paddingTop: 18,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  guidanceTitle: { color: colors.text, fontSize: 12.5, fontWeight: "900", marginLeft: 10 },
  guidanceText: { color: colors.muted, fontSize: 10.5, lineHeight: 16, marginLeft: 10, marginTop: 3 },
  pressed: { opacity: 0.72 },
});
});
