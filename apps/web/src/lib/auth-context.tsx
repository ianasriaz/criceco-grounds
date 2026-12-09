'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { UserRole } from '@criceco/shared';
import { apiFetch } from './api';

export interface AuthPrincipal {
  sub: string;
  email: string;
  role: UserRole;
  fullName?: string;
}

export type LoginOutcome =
  | { status: 'AUTHENTICATED'; principal: AuthPrincipal }
  | { status: 'NEW_PASSWORD_REQUIRED'; session: string; email: string };

interface StoredSession {
  idToken: string;
  accessToken: string;
  principal: AuthPrincipal;
}

interface AuthContextValue {
  principal: AuthPrincipal | null;
  token: string | null;
  isHydrating: boolean;
  signIn: (email: string, password: string) => Promise<LoginOutcome>;
  completeNewPassword: (
    email: string,
    session: string,
    newPassword: string,
  ) => Promise<AuthPrincipal>;
  signOut: () => void;
}

const STORAGE_KEY = 'criceco_ground_portal_session';
const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [isHydrating, setIsHydrating] = useState(true);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      try {
        const raw = window.sessionStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as StoredSession;
        if (!parsed?.idToken) return;
        const verified = await apiFetch<{ principal: AuthPrincipal }>('/auth/me', {
          token: parsed.idToken,
        });
        if (active) {
          setSession({ ...parsed, principal: verified.principal });
        }
      } catch {
        window.sessionStorage.removeItem(STORAGE_KEY);
      } finally {
        if (active) setIsHydrating(false);
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  const persistSession = useCallback((next: StoredSession) => {
    setSession(next);
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }, []);

  const signIn = useCallback(
    async (email: string, password: string): Promise<LoginOutcome> => {
      const res = await apiFetch<
        | {
            status: 'AUTHENTICATED';
            idToken: string;
            accessToken: string;
            principal: AuthPrincipal;
          }
        | {
            status: 'NEW_PASSWORD_REQUIRED';
            session: string;
            email: string;
          }
      >('/auth/login', {
        method: 'POST',
        body: { email, password },
      });

      if (res.status === 'NEW_PASSWORD_REQUIRED') {
        return res;
      }

      persistSession({
        idToken: res.idToken,
        accessToken: res.accessToken,
        principal: res.principal,
      });
      return { status: 'AUTHENTICATED', principal: res.principal };
    },
    [persistSession],
  );

  const completeNewPassword = useCallback(
    async (email: string, challengeSession: string, newPassword: string) => {
      const res = await apiFetch<{
        status: 'AUTHENTICATED';
        idToken: string;
        accessToken: string;
        principal: AuthPrincipal;
      }>('/auth/complete-new-password', {
        method: 'POST',
        body: { email, session: challengeSession, newPassword },
      });

      persistSession({
        idToken: res.idToken,
        accessToken: res.accessToken,
        principal: res.principal,
      });
      return res.principal;
    },
    [persistSession],
  );

  const signOut = useCallback(() => {
    setSession(null);
    window.sessionStorage.removeItem(STORAGE_KEY);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        principal: session?.principal ?? null,
        token: session?.idToken ?? null,
        isHydrating,
        signIn,
        completeNewPassword,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
