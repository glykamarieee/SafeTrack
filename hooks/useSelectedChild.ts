import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";

import { useAuthStore } from "../store/authStore";
import type { Child } from "../types/safetrack";

/**
 * The child a guardian is monitoring (1:1 monitoring, chairman's comment
 * 2026-12-03). It is chosen on one page, Select Child to Monitor
 * (`app/(app)/select-child.tsx`), and every guardian screen (Home, Location,
 * Safety, Notifications, AI notices, Safe Zones, History, Emergency contacts)
 * shows only that child. The choice is remembered on the device, so the app
 * reopens on the same child. Falls back to the first child when the chosen one
 * is gone (deleted, or another account signed in).
 */
const STORAGE_KEY = "safetrack.monitoredChild";

const useSelectedChildStore = create<{ childId: string | null; select: (childId: string) => void }>((set) => ({
  childId: null,
  select: (childId) => {
    set({ childId });
    void AsyncStorage.setItem(STORAGE_KEY, childId).catch(() => undefined);
  },
}));

// Restore the remembered child once, at start-up (a newer choice wins).
void AsyncStorage.getItem(STORAGE_KEY)
  .then((saved) => {
    if (saved && !useSelectedChildStore.getState().childId) useSelectedChildStore.setState({ childId: saved });
  })
  .catch(() => undefined);

export function selectChild(childId: string) {
  useSelectedChildStore.getState().select(childId);
}

export function useSelectedChild(): { child: Child | null; children: Child[]; select: (childId: string) => void } {
  const children = useAuthStore((state) => state.linkedChildren);
  const childId = useSelectedChildStore((state) => state.childId);
  const select = useSelectedChildStore((state) => state.select);
  const child = children.find((item) => item.id === childId) ?? children[0] ?? null;
  return { child, children, select };
}
