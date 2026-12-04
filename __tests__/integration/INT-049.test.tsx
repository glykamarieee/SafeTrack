/**
 * Integration testing after the final oral defense (2026-12-03): Dashboard
 * Management Module to Tap-and-Shake SOS Confirmation and Re-Alert Module.
 * While the guardian monitors UT Child One, UT Child Two's phone sends an SOS:
 * the Monitoring bar shows it in red and switching shows UT Child Two.
 */
import { Text } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { ChildSwitcher } from "../../components/common/ChildSwitcher";
import { selectChild, useSelectedChild } from "../../hooks/useSelectedChild";
import { useAuthStore } from "../../store/authStore";
import { useSosStore } from "../../store/sosStore";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";
import { CHILD, childPhoneSos, cleanUp } from "./revisionHelpers";

jest.setTimeout(120_000);
const { router } = require("expo-router");

function Monitored() {
  const { child } = useSelectedChild();
  return <Text testID="monitored">{child?.fullName ?? "none"}</Text>;
}

beforeAll(() => signInAs(accounts.guardianWithChild));
afterAll(async () => { await cleanUp(); await signOutLocally(); });

test("INT-049: Show another child's SOS while monitoring one child", async () => {
  const one = useAuthStore.getState().linkedChildren.find((c) => c.fullName === "UT Child One")!;
  selectChild(one.id);
  await childPhoneSos();
  await useSosStore.getState().loadActiveAll();
  const alerting = useSosStore.getState().activeAll.map((a) => a.childId);
  expect(alerting).toContain(CHILD);

  await render(<><ChildSwitcher alertChildIds={alerting} /><Monitored /></>);
  expect(screen.getByTestId("monitored").props.children).toBe("UT Child One");
  const red = screen.getByText(/has an active SOS · tap to switch/);
  await act(async () => fireEvent.press(red));
  expect(router.push).toHaveBeenCalledWith("/(app)/select-child");
  await act(async () => selectChild(CHILD));
  expect(screen.getByTestId("monitored").props.children).toBe("UT Child Two");
  recordActual(MODULE, "INT-049", "While monitoring UT Child One, UT Child Two's SOS showed as a red line under the Monitoring bar; it opened Select Child to Monitor and switching made the app show UT Child Two.");
});
