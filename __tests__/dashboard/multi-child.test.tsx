/**
 * Multiple children with 1:1 monitoring (panel and chairman's comments,
 * 2026-12-03): the guardian chooses the monitored child on one page, Select
 * Child to Monitor, and every screen shows only that child. Free plan: two
 * child profiles. Mocked data only: no server, no rows.
 */
jest.mock("../../lib/supabase", () => ({ supabase: { auth: { signOut: () => Promise.resolve({ error: null }) } } }));

import AsyncStorage from "@react-native-async-storage/async-storage";
import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { ChildSwitcher } from "../../components/common/ChildSwitcher";
import SelectChildScreen from "../../app/(app)/select-child";
import { selectChild, useSelectedChild } from "../../hooks/useSelectedChild";
import { openAddChild } from "../../lib/childPlan";
import { useAuthStore } from "../../store/authStore";
import { useSosStore } from "../../store/sosStore";

const { router } = require("expo-router");

const ana = { id: "child-ana", fullName: "Ana Cruz", age: 9, relationship: "Mother", trackingSource: "smartwatch" };
const ben = { id: "child-ben", fullName: "Ben Cruz", age: 12, relationship: "Mother", trackingSource: "mobile" };

function setChildren(children: unknown[]) {
  useAuthStore.setState({ linkedChildren: children as never });
}

function Selected() {
  const { child } = useSelectedChild();
  const { Text } = require("react-native");
  return <Text testID="selected">{child?.fullName ?? "none"}</Text>;
}

beforeEach(() => {
  selectChild("");
  useSosStore.setState({ activeAll: [] } as never);
  router.push.mockClear();
  router.navigate.mockClear();
});

describe("1:1 monitoring of multiple children", () => {
  it("every screen shows a Monitoring bar for the selected child that opens Select Child to Monitor", async () => {
    setChildren([ana, ben]);
    await render(<ChildSwitcher />);
    const bar = screen.getByLabelText("Monitoring Ana Cruz. Change monitored child");
    await act(async () => fireEvent.press(bar));
    expect(router.push).toHaveBeenCalledWith("/(app)/select-child");
  });

  it("Select Child to Monitor lists every child; choosing Child 2 makes the whole app show Child 2", async () => {
    setChildren([ana, ben]);
    await render(
      <>
        <SelectChildScreen />
        <Selected />
      </>,
    );
    expect(screen.getByLabelText("Ana Cruz, currently monitored")).toBeTruthy();
    expect(screen.getByLabelText("Ben Cruz")).toBeTruthy();
    expect(screen.getByTestId("selected").props.children).toBe("Ana Cruz");

    await act(async () => fireEvent.press(screen.getByLabelText("Ben Cruz")));
    expect(screen.getByTestId("selected").props.children).toBe("Ben Cruz");
    expect(router.navigate).toHaveBeenCalledWith("/(app)/home");

    // Switching back to Child 1 from the same page.
    await act(async () => fireEvent.press(screen.getByLabelText("Ana Cruz")));
    expect(screen.getByTestId("selected").props.children).toBe("Ana Cruz");
  });

  it("the choice is remembered on the device", async () => {
    setChildren([ana, ben]);
    selectChild("child-ben");
    expect(await AsyncStorage.getItem("safetrack.monitoredChild")).toBe("child-ben");
  });

  it("an active SOS of the other child is shown in red on the Monitoring bar", async () => {
    setChildren([ana, ben]);
    await render(<ChildSwitcher alertChildIds={["child-ben"]} />);
    expect(screen.getByLabelText("Ben Cruz has an active SOS. Open Select Child to Monitor")).toBeTruthy();
  });

  it("with one child the bar shows only on Home and Location (showAdd)", async () => {
    setChildren([ana]);
    await render(<ChildSwitcher />);
    expect(screen.queryByLabelText("Monitoring Ana Cruz. Change monitored child")).toBeNull();
    await render(<ChildSwitcher showAdd />);
    expect(screen.getByLabelText("Monitoring Ana Cruz. Change monitored child")).toBeTruthy();
  });

  it("free plan: Add child opens registration below 2 children and the subscription notice at 2", async () => {
    const { Alert } = require("react-native");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);

    openAddChild(router, 1);
    expect(router.push).toHaveBeenCalledWith({ pathname: "/(auth)/child-registration", params: { add: "1" } });

    router.push.mockClear();
    openAddChild(router, 2);
    expect(router.push).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith(
      "Child limit reached",
      "The free plan supports up to 2 child profiles. Upgrade your plan to monitor more children.",
      expect.any(Array),
    );
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    buttons.find((b) => b.text === "View plans")!.onPress!();
    expect(router.push).toHaveBeenCalledWith("/(app)/plans");
    alert.mockRestore();
  });
});
