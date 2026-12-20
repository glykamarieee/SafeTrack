/**
 * Unit testing after the final oral defense (2026-12-03), Child Registration and
 * Device Linking Module, Register Another Child (CASE-378). Live database: the
 * test guardian without children registers two phone-only children, then a
 * third is refused by the free-plan rule (trigger person_relationships_child_limit,
 * migration 20261203b). Both children are deleted again at the end.
 */
import { supabase } from "../../lib/supabase";
import { isChildLimitError } from "../../lib/childPlan";
import { completeChildRegistration } from "../../services/childOnboardingService";
import { accounts } from "../setup/accounts";
import { recordActual } from "../setup/record";
import { signInAs, signOutLocally } from "../setup/session";

jest.setTimeout(120_000);

const MODULE = "childRegistration";
const child = (n: number) => ({ fullName: `UT Limit Child ${n}`, age: 8 + n, relationship: "Mother", trackingSource: "mobile" as const });

beforeAll(async () => {
  await signInAs(accounts.guardianNoChild);
  // A run that stopped early can leave its test children behind: start from none.
  const { data } = await supabase.from("children").select("id");
  for (const row of data ?? []) await supabase.rpc("delete_my_child", { p_child_id: row.id });
});

afterAll(async () => {
  // Every child of this test account is a test child: delete them all (soft delete).
  // Sign in again first: the session may already be gone here, and then nothing would be deleted.
  await signInAs(accounts.guardianNoChild);
  const { data } = await supabase.from("children").select("id");
  for (const row of data ?? []) await supabase.rpc("delete_my_child", { p_child_id: row.id });
  await signOutLocally();
});

describe("Register another child (free plan)", () => {
  test("CASE-378: Guardian with two children registers a third child", async () => {
    const { data: start } = await supabase.from("children").select("id");
    expect(start ?? []).toHaveLength(0);

    for (const n of [1, 2]) {
      await completeChildRegistration(child(n) as never);
    }
    const { data: two } = await supabase.from("children").select("id");
    expect(two).toHaveLength(2);

    let refused: unknown = null;
    try {
      await completeChildRegistration(child(3) as never);
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeTruthy();
    expect(isChildLimitError(refused)).toBe(true);
    const { data: after } = await supabase.from("children").select("id");
    expect(after).toHaveLength(2);
    recordActual(MODULE, "CASE-378", `The third child was refused: "${(refused as Error).message}" The account kept 2 children.`);
  });
});
