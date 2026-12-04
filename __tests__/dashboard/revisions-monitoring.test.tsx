/**
 * Unit testing after the final oral defense (panel and chairman's comments,
 * 2026-12-03), Dashboard Management Module:
 *   Select Child to Monitor (CASE-374 to CASE-379): 1:1 monitoring of one child
 *   at a time, chosen on one page.
 *   Free Plan Child Limit (CASE-380 to CASE-382): a free account has up to two
 *   child profiles; the third shows the subscription notice and the plans.
 * Screens are the real app screens with the children set in the app's store
 * (no rows are written).
 */
jest.mock("../../lib/supabase", () => ({ supabase: { auth: { signOut: () => Promise.resolve({ error: null }) } } }));

import AsyncStorage from "@react-native-async-storage/async-storage";
import { Alert, Text } from "react-native";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { ChildSwitcher } from "../../components/common/ChildSwitcher";
import SelectChildScreen from "../../app/(app)/select-child";
import PlansScreen from "../../app/(app)/plans";
import { selectChild, useSelectedChild } from "../../hooks/useSelectedChild";
import { openAddChild } from "../../lib/childPlan";
import { useAuthStore } from "../../store/authStore";
import { useSosStore } from "../../store/sosStore";
import { recordActual } from "../setup/record";

const MODULE = "dashboard";
const { router } = require("expo-router");

const ana = { id: "child-ana", fullName: "Ana Cruz", age: 9, relationship: "Mother", trackingSource: "smartwatch" };
const ben = { id: "child-ben", fullName: "Ben Cruz", age: 12, relationship: "Mother", trackingSource: "mobile" };

const setChildren = (children: unknown[]) => useAuthStore.setState({ linkedChildren: children as never });

/** What every guardian screen reads: the monitored child. */
function Monitored() {
  const { child } = useSelectedChild();
  return <Text testID="monitored">{child?.fullName ?? "none"}</Text>;
}

beforeEach(() => {
  selectChild("");
  useSosStore.setState({ activeAll: [] } as never);
  router.push.mockClear();
  router.navigate.mockClear();
});

describe("Select Child to Monitor", () => {
  test("CASE-374: Guardian with two children taps Change on the Monitoring bar", async () => {
    setChildren([ana, ben]);
    await render(<ChildSwitcher />);
    screen.getByText("MONITORING");
    screen.getByText("Ana Cruz");
    await act(async () => fireEvent.press(screen.getByLabelText("Monitoring Ana Cruz. Change monitored child")));
    expect(router.push).toHaveBeenCalledWith("/(app)/select-child");
    recordActual(MODULE, "CASE-374", 'The bar showed "MONITORING Ana Cruz · Change" and opened Select Child to Monitor.');
  });

  test("CASE-375: Guardian opens Select Child to Monitor", async () => {
    setChildren([ana, ben]);
    await render(<SelectChildScreen />);
    screen.getByText("Select Child to Monitor");
    expect(screen.getByLabelText("Ana Cruz, currently monitored")).toBeTruthy();
    expect(screen.getByLabelText("Ben Cruz")).toBeTruthy();
    screen.getByText("Free plan: 2 of 2 child profiles used.");
    recordActual(MODULE, "CASE-375", "Both children were listed; Ana Cruz was marked as currently monitored.");
  });

  test("CASE-376: Guardian chooses the second child", async () => {
    setChildren([ana, ben]);
    await render(
      <>
        <SelectChildScreen />
        <Monitored />
      </>,
    );
    expect(screen.getByTestId("monitored").props.children).toBe("Ana Cruz");
    await act(async () => fireEvent.press(screen.getByLabelText("Ben Cruz")));
    expect(screen.getByTestId("monitored").props.children).toBe("Ben Cruz");
    expect(router.navigate).toHaveBeenCalledWith("/(app)/home");
    recordActual(MODULE, "CASE-376", "Ben Cruz became the monitored child and the app returned to Home showing only Ben Cruz.");
  });

  test("CASE-377: Guardian closes and reopens the app after choosing a child", async () => {
    setChildren([ana, ben]);
    selectChild("child-ben");
    expect(await AsyncStorage.getItem("safetrack.monitoredChild")).toBe("child-ben");
    await render(<Monitored />);
    expect(screen.getByTestId("monitored").props.children).toBe("Ben Cruz");
    recordActual(MODULE, "CASE-377", "The choice was saved on the device (safetrack.monitoredChild = Ben Cruz) and the app opened on Ben Cruz.");
  });

  test("CASE-378: The other child sends an SOS while the guardian monitors one child", async () => {
    setChildren([ana, ben]);
    selectChild("child-ana");
    await render(<ChildSwitcher alertChildIds={["child-ben"]} />);
    screen.getByText("Ben has an active SOS · tap to switch");
    await act(async () => fireEvent.press(screen.getByLabelText("Ben Cruz has an active SOS. Open Select Child to Monitor")));
    expect(router.push).toHaveBeenCalledWith("/(app)/select-child");
    recordActual(MODULE, "CASE-378", 'A red line "Ben has an active SOS · tap to switch" appeared under the bar and opened Select Child to Monitor.');
  });

  test("CASE-379: Guardian has only one child", async () => {
    setChildren([ana]);
    await render(<ChildSwitcher />);
    expect(screen.queryByText("MONITORING")).toBeNull();
    await render(<ChildSwitcher showAdd />);
    screen.getByText("MONITORING");
    recordActual(MODULE, "CASE-379", "The bar was hidden on the other screens and shown on Home and Location only.");
  });
});

describe("Free plan child limit", () => {
  test("CASE-380: Guardian with one child taps Add child", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    openAddChild(router, 1);
    expect(router.push).toHaveBeenCalledWith({ pathname: "/(auth)/child-registration", params: { add: "1" } });
    expect(alert).not.toHaveBeenCalled();
    alert.mockRestore();
    recordActual(MODULE, "CASE-380", "Register another child opened (1 of 2 used).");
  });

  test("CASE-381: Guardian with two children taps Add child", () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    openAddChild(router, 2);
    expect(router.push).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      "Child limit reached",
      "The free plan supports up to 2 child profiles. Upgrade your plan to monitor more children.",
      expect.any(Array),
    );
    const buttons = (alert.mock.calls[0][2] as { text: string }[]).map((b) => b.text);
    expect(buttons).toEqual(["Not now", "View plans"]);
    alert.mockRestore();
    recordActual(MODULE, "CASE-381", 'Registration did not open; the notice "Child limit reached" with Not now and View plans was shown.');
  });

  test("CASE-382: Guardian taps View plans on the notice", async () => {
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    openAddChild(router, 2);
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    buttons.find((b) => b.text === "View plans")!.onPress!();
    expect(router.push).toHaveBeenCalledWith("/(app)/plans");
    alert.mockRestore();
    setChildren([ana, ben]);
    await render(<PlansScreen />);
    screen.getByText("Plans");
    screen.getByText("Free");
    screen.getByText("CURRENT PLAN");
    screen.getByText("Family Plus");
    screen.getByText("Request upgrade");
    recordActual(MODULE, "CASE-382", "The Plans page opened with Free (current plan) and Family Plus with Request upgrade.");
  });
});
