"use client";

import { createContext, useContext, type ReactNode } from "react";
import { SessionProvider, useSession } from "next-auth/react";

/**
 * The signed-in user, resolved once on the server and handed down with the page.
 *
 * Every page and shell component used to call `useSession()`, which made the
 * client ask `/api/auth/session` again before it could render anything — a
 * request sitting in front of the page's own data. The server layout already
 * knows this user (it has just read the row to resolve the permissions), so it
 * passes the same facts down and the client renders on the first paint.
 *
 * The degraded path is unchanged: when the server lookup failed, the provider
 * mounts a real next-auth SessionProvider and reads the session on the client,
 * exactly as the app did before.
 */
export interface SessionUser {
  id: string;
  name?: string | null;
  email?: string | null;
  role?: string;
  /** The role's own name, so the header can print «مهندس» and not the enum base. */
  roleName?: string | null;
  companyId?: string | null;
}

export interface SessionUserValue {
  user: SessionUser | null;
  /** True once the answer is known; false while a client-side read is in flight. */
  ready: boolean;
}

const SessionUserContext = createContext<SessionUserValue>({ user: null, ready: false });

function ClientSessionUser({ children }: { children: ReactNode }) {
  const { data, status } = useSession();
  const value: SessionUserValue = {
    user: (data?.user as SessionUser | undefined) ?? null,
    ready: status !== "loading",
  };
  return <SessionUserContext.Provider value={value}>{children}</SessionUserContext.Provider>;
}

export function SessionUserProvider({
  initial,
  children,
}: {
  initial: SessionUser | null;
  children: ReactNode;
}) {
  if (initial) {
    return (
      <SessionUserContext.Provider value={{ user: initial, ready: true }}>
        {children}
      </SessionUserContext.Provider>
    );
  }
  return (
    <SessionProvider>
      <ClientSessionUser>{children}</ClientSessionUser>
    </SessionProvider>
  );
}

export function useSessionUser(): SessionUserValue {
  return useContext(SessionUserContext);
}
