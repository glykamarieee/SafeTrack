/**
 * Multiple children (panel comment, 2026-12-03): a guardian can register
 * another child and swap between children from Home and Location. The child
 * chips share one selection with every guardian screen. Mocked data only: no
 * server, no rows.
 */
jest.mock("../../lib/supabase", () => ({ supabase: { auth: { signOut: () => Promise.resolve({ error: null }) } } }));

import { act, fireEvent, render, screen } from "@testing-library/react-native";

import { ChildSwitcher } from "../../components/common/ChildSwitcher";
import { selectChild, useSelectedChild } from "../../hooks/useSelectedChild";
import { useAuthStore } from "../../store/authStore";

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
});

describe("multiple children", () => {
  it("shows one chip per child and an Add child chip on Home/Location", async () => {
    setChildren([ana, ben]);
    await render(<ChildSwitcher showAdd />);
    expect(screen.getByLabelText("Ana Cruz")).toBeTruthy();
    expect(screen.getByLabelText("Ben Cruz")).toBeTruthy();
    expect(screen.getByLabelText("Register another child, free plan limit reached")).toBeTruthy();
  });

  it("with one child, still offers Add child so a second can be registered", async () => {
    setChildren([ana]);
    await render(<ChildSwitcher showAdd />);
    expect(screen.getByLabelText("Ana Cruz")).toBeTruthy();
    await act(async () => fireEvent.press(screen.getByLabelText("Register another child")));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/(auth)/child-registration", params: { add: "1" } });
  });

  it("swapping to the other child changes the selected child for every screen", async () => {
    setChildren([ana, ben]);
    await render(
      <>
        <ChildSwitcher showAdd />
        <Selected />
      </>,
    );
    expect(screen.getByTestId("selected").props.children).toBe("Ana Cruz");
    await act(async () => fireEvent.press(screen.getByLabelText("Ben Cruz")));
    expect(screen.getByTestId("selected").props.children).toBe("Ben Cruz");
    await act(async () => fireEvent.press(screen.getByLabelText("Ana Cruz")));
    expect(screen.getByTestId("selected").props.children).toBe("Ana Cruz");
  });

  it("marks the other child's active SOS with a red dot label", async () => {
    setChildren([ana, ben]);
    await render(<ChildSwitcher showAdd alertChildIds={["child-ben"]} />);
    expect(screen.getByLabelText("Ben Cruz, active SOS")).toBeTruthy();
  });

  it("free plan: with 2 children, Add child shows the subscription notice instead of registration", async () => {
    const { Alert } = require("react-native");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    router.push.mockClear();
    setChildren([ana, ben]);
    await render(<ChildSwitcher showAdd />);
    await act(async () => fireEvent.press(screen.getByLabelText("Register another child, free plan limit reached")));
    expect(router.push).not.toHaveBeenCalledWith({ pathname: "/(auth)/child-registration", params: { add: "1" } });
    expect(alert).toHaveBeenCalledWith(
      "Child limit reached",
      "The free plan supports up to 2 child profiles. Upgrade your plan to monitor more children.",
      expect.any(Array),
    );
    // "View plans" opens the Plans screen.
    const buttons = alert.mock.calls[0][2] as { text: string; onPress?: () => void }[];
    buttons.find((b) => b.text === "View plans")!.onPress!();
    expect(router.push).toHaveBeenCalledWith("/(app)/plans");
    alert.mockRestore();
  });

  it("screens without Add (e.g. Notifications) hide the chips when there is only one child", async () => {
    setChildren([ana]);
    await render(<ChildSwitcher />);
    expect(screen.queryByLabelText("Ana Cruz")).toBeNull();
  });
});
