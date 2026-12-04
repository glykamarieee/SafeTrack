/**
 * Integration testing after the final oral defense (2026-12-03): Child
 * Registration and Device Linking Module to Dashboard Management Module. The
 * test guardian without children registers two children; both appear on Select
 * Child to Monitor ("2 of 2"); a third is refused by the server and the app
 * shows the subscription notice. The test children are deleted at the end.
 */
import { Alert } from "react-native";
import { render, screen } from "@testing-library/react-native";

import SelectChildScreen from "../../app/(app)/select-child";
import { isChildLimitError, openAddChild } from "../../lib/childPlan";
import { supabase } from "../../lib/supabase";
import { completeChildRegistration } from "../../services/childOnboardingService";
import { useAuthStore } from "../../store/authStore";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";
import { MODULE } from "./helpers";

jest.setTimeout(180_000);
const { router } = require("expo-router");
const child = (n: number) => ({ fullName: `UT Plan Child ${n}`, age: 8 + n, relationship: "Mother", trackingSource: "mobile" }) as never;

/** Every child of this test account is a test child: remove them all (soft delete). */
async function removeTestChildren() {
  await signInAs(accounts.guardianNoChild);
  for (const row of (await supabase.from("children").select("id")).data ?? []) {
    const { error } = await supabase.rpc("delete_my_child", { p_child_id: row.id });
    if (error) throw new Error(error.message);
  }
}
beforeAll(removeTestChildren);
afterAll(async () => { await removeTestChildren(); await signOutLocally(); });

test("INT-053: Register children up to the free plan limit and monitor them", async () => {
  await completeChildRegistration(child(1));
  await completeChildRegistration(child(2));
  await useAuthStore.getState().refreshLinkedChildren();
  const names = useAuthStore.getState().linkedChildren.map((c) => c.fullName).sort();
  expect(names).toEqual(["UT Plan Child 1", "UT Plan Child 2"]);

  await render(<SelectChildScreen />);
  screen.getByLabelText(/^UT Plan Child 1/);
  screen.getByLabelText(/^UT Plan Child 2/);
  expect(screen.getAllByLabelText(/currently monitored$/)).toHaveLength(1);
  screen.getByText("Free plan: 2 of 2 child profiles used.");

  const refused = await completeChildRegistration(child(3)).then(() => null, (e) => e);
  expect(isChildLimitError(refused)).toBe(true);
  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
  openAddChild(router, useAuthStore.getState().linkedChildren.length);
  expect(alert.mock.calls[0][0]).toBe("Child limit reached");
  recordActual(MODULE, "INT-053", `Both registered children appeared on Select Child to Monitor ("Free plan: 2 of 2 child profiles used."); the third was refused by the server ("${refused.message}") and the app showed "Child limit reached" with View plans.`);
});
