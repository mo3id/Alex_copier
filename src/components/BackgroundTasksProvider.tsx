"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface BackgroundTasksContextValue {
  enabled: boolean;
  setEnabled: (enabled: boolean) => void;
}

const BackgroundTasksContext = createContext<BackgroundTasksContextValue>({
  enabled: false,
  setEnabled: () => {},
});

export function BackgroundTasksProvider({
  initialEnabled = false,
  children,
}: {
  initialEnabled?: boolean;
  children: ReactNode;
}) {
  const [enabled, setEnabledState] = useState(Boolean(initialEnabled));
  const setEnabled = useCallback((next: boolean) => setEnabledState(Boolean(next)), []);
  const value = useMemo(() => ({ enabled, setEnabled }), [enabled, setEnabled]);

  return <BackgroundTasksContext.Provider value={value}>{children}</BackgroundTasksContext.Provider>;
}

export function useBackgroundTasksEnabled(): boolean {
  return useContext(BackgroundTasksContext).enabled;
}

export function useSetBackgroundTasksEnabled(): (enabled: boolean) => void {
  return useContext(BackgroundTasksContext).setEnabled;
}
