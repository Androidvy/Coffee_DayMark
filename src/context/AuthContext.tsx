import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  applyActionCode,
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type User,
} from "firebase/auth";
import { auth, googleProvider } from "../lib/firebase";
import {
  checkAdminAccess,
  ensureUserProfile,
  recordUserLoginTimestamp,
  updateCustomerProfile,
  type CustomerProfile,
} from "../services/firebaseStore";
import {
  clearActivePendingResetSession,
  createPasswordResetSession,
  type CreatedResetSession,
} from "../services/passwordResetSync";
import {
  classifyInvalidAuthError,
  clearLocalAuthSessionData,
  getAuthSessionMessage,
  isAuthNetworkError,
  type AuthSessionErrorCode,
} from "../utils/authSession";

export type VerifySessionResult =
  | { ok: true; user: User; isVerified: boolean }
  | { ok: false; code: AuthSessionErrorCode; message: string };

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  isVerified: boolean;
  isAdmin: boolean;
  profile: CustomerProfile | null;
  loginWithGoogle: () => Promise<User>;
  loginWithEmail: (email: string, password: string) => Promise<User>;
  signupWithEmail: (
    displayName: string,
    email: string,
    password: string,
    coffeePreference?: "whole-bean" | "ground"
  ) => Promise<User>;
  requestPasswordReset: (email: string) => Promise<CreatedResetSession | null>;
  verifyResetCode: (oobCode: string) => Promise<string>;
  confirmNewPassword: (oobCode: string, newPassword: string) => Promise<void>;
  verifyEmailActionCode: (oobCode: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshAuthUser: () => Promise<boolean>;
  verifyActiveAuthSession: (options?: {
    requireVerified?: boolean;
  }) => Promise<VerifySessionResult>;
  forceInvalidateSession: () => Promise<void>;
  logout: () => Promise<void>;
  updateProfileData: (patch: {
    displayName: string;
    phone: string;
    defaultPincode: string;
    coffeePreference?: "whole-bean" | "ground";
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function formatFirebaseAuthError(error: unknown): string {
  const code = (error as { code?: string })?.code || "";
  switch (code) {
    case "auth/operation-not-allowed":
    case "auth/admin-restricted-operation":
      return "Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). You can enable it there or use Google Sign-In immediately.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/weak-password":
      return "Password must be at least 6 characters long.";
    case "auth/user-disabled":
      return "This account has been disabled. Please contact support or sign in with another account.";
    case "auth/user-token-expired":
    case "auth/invalid-user-token":
    case "auth/token-expired":
    case "auth/user-token-revoked":
    case "auth/id-token-revoked":
      return "Your session has expired or is no longer valid. Please sign in again.";
    case "auth/user-not-found":
      return "Your account no longer exists. Please create a new account to continue with DAYMARK.";
    case "auth/wrong-password":
      return "Incorrect password. Please check your password and try again.";
    case "auth/invalid-credential":
      return "Incorrect email or password, or your account may no longer exist. Please check your credentials or create a new account.";
    case "auth/popup-closed-by-user":
      return "Sign-in popup was closed before completing authentication.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in popup. Please allow popups for this site and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment before trying again.";
    case "auth/expired-action-code":
      return "This password reset link has expired. Please request a new reset email below.";
    case "auth/invalid-action-code":
      return "This reset link is invalid or has already been used. Please request a new reset email below.";
    case "auth/network-request-failed":
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return "You appear to be offline. Reconnect to the internet and try again.";
      }
      return "Unable to reach Firebase Authentication right now. Check your internet connection, VPN/firewall, browser extensions/blockers, and device date & time, then try again.";
    case "auth/unauthorized-continue-uri":
    case "auth/invalid-continue-uri":
      return "This site domain is not authorized yet in Firebase Authentication. Add this domain under Authentication → Settings → Authorized domains.";
    case "auth/unauthorized-domain":
      return "This domain is not authorized for Google Sign-In. Add it in Firebase Console under Authentication → Settings → Authorized domains.";
    default:
      return error instanceof Error ? error.message : "Authentication failed. Please try again.";
  }
}

function createAuthError(error: unknown): Error & { code?: string } {
  const formatted = new Error(formatFirebaseAuthError(error)) as Error & { code?: string };
  const code = (error as { code?: unknown })?.code;
  if (typeof code === "string" && code) {
    formatted.code = code;
  }
  return formatted;
}

async function retryOnAuthNetworkError<T>(fn: () => Promise<T>, delaysMs = [600, 1400]): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= delaysMs.length; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (
        !isAuthNetworkError(error) ||
        attempt === delaysMs.length ||
        (typeof navigator !== "undefined" && !navigator.onLine)
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
  throw lastError;
}

async function ensureFreshVerifiedToken(
  currentUser: User,
  forceRefresh = false
): Promise<{ verified: boolean; invalidCode?: AuthSessionErrorCode }> {
  if (!currentUser.emailVerified) return { verified: false };
  try {
    if (forceRefresh) {
      await currentUser.getIdToken(true);
    }
    const tokenRes = await currentUser.getIdTokenResult();
    if (tokenRes.claims.email_verified === true) {
      return { verified: true };
    }
    await currentUser.getIdToken(true);
    const refreshedRes = await currentUser.getIdTokenResult();
    return { verified: refreshedRes.claims.email_verified === true };
  } catch (error) {
    const classified = classifyInvalidAuthError(error);
    if (classified) {
      return { verified: false, invalidCode: classified.code };
    }
    return { verified: false };
  }
}

const inFlightVerifyCodeCalls = new Map<string, Promise<void>>();

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);
  const lastFocusCheckRef = useRef<number>(0);

  const forceInvalidateSession = useCallback(async () => {
    clearLocalAuthSessionData();
    setUser(null);
    setProfile(null);
    setIsAdmin(false);
    setIsVerified(false);
    await signOut(auth).catch(() => undefined);
  }, []);

  const hydrateUserState = useCallback(
    async (
      currentUser: User | null,
      forceTokenRefresh = false,
      verifyLiveAccount = false
    ): Promise<{ verified: boolean; invalidated: boolean; invalidCode?: AuthSessionErrorCode }> => {
      if (!currentUser) {
        setProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        return { verified: false, invalidated: false };
      }

      if (verifyLiveAccount) {
        try {
          await reload(currentUser);
          await currentUser.getIdToken(true);
        } catch (error) {
          const classified = classifyInvalidAuthError(error);
          if (classified) {
            await forceInvalidateSession();
            return { verified: false, invalidated: true, invalidCode: classified.code };
          }
          if (!isAuthNetworkError(error)) {
            await forceInvalidateSession();
            return {
              verified: false,
              invalidated: true,
              invalidCode: "AUTH_SESSION_INVALID",
            };
          }
        }
      }

      const tokenResult = await ensureFreshVerifiedToken(currentUser, forceTokenRefresh);
      if (tokenResult.invalidCode) {
        await forceInvalidateSession();
        return { verified: false, invalidated: true, invalidCode: tokenResult.invalidCode };
      }
      if (!tokenResult.verified) {
        setProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        return { verified: false, invalidated: false };
      }

      if (auth.currentUser?.uid !== currentUser.uid) {
        return { verified: false, invalidated: true };
      }

      setIsVerified(true);

      const [profResult, adminResult] = await Promise.allSettled([
        ensureUserProfile(currentUser),
        checkAdminAccess(currentUser),
      ]);

      if (auth.currentUser?.uid !== currentUser.uid) {
        return { verified: false, invalidated: true };
      }

      if (profResult.status === "fulfilled" && profResult.value) {
        setProfile(profResult.value);
      } else {
        setProfile((prev) => (prev && prev.uid === currentUser.uid ? prev : null));
      }
      setIsAdmin(adminResult.status === "fulfilled" ? adminResult.value : false);
      return { verified: true, invalidated: false };
    },
    [forceInvalidateSession]
  );

  const verifyActiveAuthSession = useCallback(
    async (options?: { requireVerified?: boolean }): Promise<VerifySessionResult> => {
      const requireVerified = options?.requireVerified ?? false;
      const active = auth.currentUser;
      if (!active) {
        clearLocalAuthSessionData();
        setUser(null);
        setProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        return {
          ok: false,
          code: "AUTH_LOGGED_OUT",
          message: getAuthSessionMessage("AUTH_LOGGED_OUT"),
        };
      }

      try {
        await reload(active);
        await active.getIdToken(true);
        const tokenRes = await active.getIdTokenResult();
        const verified = active.emailVerified && tokenRes.claims.email_verified === true;

        const nextActive = auth.currentUser || active;
        setUser((prev) =>
          prev &&
          prev.uid === nextActive.uid &&
          prev.emailVerified === nextActive.emailVerified &&
          prev.displayName === nextActive.displayName
            ? prev
            : nextActive
        );
        setIsVerified(verified);

        if (requireVerified && !verified) {
          return {
            ok: false,
            code: "AUTH_UNVERIFIED",
            message: getAuthSessionMessage("AUTH_UNVERIFIED"),
          };
        }

        return { ok: true, user: auth.currentUser || active, isVerified: verified };
      } catch (error) {
        const classified = classifyInvalidAuthError(error);
        if (classified) {
          await forceInvalidateSession();
          return { ok: false, code: classified.code, message: classified.message };
        }
        if (isAuthNetworkError(error)) {
          return {
            ok: false,
            code: "AUTH_SESSION_INVALID",
            message: "Unable to verify your account right now. Please check your connection and try again.",
          };
        }
        await forceInvalidateSession();
        return {
          ok: false,
          code: "AUTH_SESSION_INVALID",
          message: getAuthSessionMessage("AUTH_SESSION_INVALID"),
        };
      }
    },
    [forceInvalidateSession]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (!nextUser) {
        setUser(null);
        setProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        setAuthReady(true);
        return;
      }

      setUser(nextUser);
      const outcome = await hydrateUserState(nextUser, true, true);
      if (outcome.invalidated) {
        setUser(null);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [hydrateUserState]);

  // Re-verify active Firebase Auth status when returning to the tab (throttled)
  useEffect(() => {
    if (!authReady || !user) return;
    const handleCheck = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - lastFocusCheckRef.current < 10_000) return;
      lastFocusCheckRef.current = now;
      void verifyActiveAuthSession({ requireVerified: false });
    };
    const handleOnline = () => {
      if (isVerified && !profile && auth.currentUser) {
        void hydrateUserState(auth.currentUser, false, false);
      }
    };
    window.addEventListener("focus", handleCheck);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleCheck);
    return () => {
      window.removeEventListener("focus", handleCheck);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleCheck);
    };
  }, [authReady, user, isVerified, profile, hydrateUserState, verifyActiveAuthSession]);

  const loginWithGoogle = useCallback(async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setUser(cred.user);
      await hydrateUserState(cred.user, false, false);
      if (cred.user.emailVerified) {
        void recordUserLoginTimestamp(cred.user.uid);
      }
      return cred.user;
    } catch (error) {
      throw createAuthError(error);
    }
  }, [hydrateUserState]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      try {
        const cred = await retryOnAuthNetworkError(() =>
          signInWithEmailAndPassword(auth, email.trim(), password)
        );
        setUser(cred.user);
        await hydrateUserState(cred.user, false, false);
        if (cred.user.emailVerified) {
          void recordUserLoginTimestamp(cred.user.uid);
        }
        return cred.user;
      } catch (error) {
        throw createAuthError(error);
      }
    },
    [hydrateUserState]
  );

  const signupWithEmail = useCallback(
    async (
      displayName: string,
      email: string,
      password: string,
      coffeePreference: "whole-bean" | "ground" = "whole-bean"
    ) => {
      try {
        try {
          window.localStorage.setItem("daymark-coffee-pref", coffeePreference);
        } catch {
          /* storage unavailable */
        }
        const cred = await retryOnAuthNetworkError(() =>
          createUserWithEmailAndPassword(auth, email.trim(), password)
        );
        if (displayName.trim()) {
          // Non-fatal: the account already exists once createUserWithEmailAndPassword resolves.
          await retryOnAuthNetworkError(() =>
            updateProfile(cred.user, { displayName: displayName.trim().slice(0, 100) })
          ).catch(() => undefined);
        }
        await sendEmailVerification(cred.user, {
          url: `${window.location.origin}/login?verified=1`,
        }).catch(async (err) => {
          const code = (err as { code?: unknown })?.code;
          if (code === "auth/unauthorized-continue-uri" || code === "auth/invalid-continue-uri") {
            await sendEmailVerification(cred.user).catch(() => undefined);
          }
        });
        setUser(cred.user);
        await hydrateUserState(cred.user, false);
        return cred.user;
      } catch (error) {
        throw createAuthError(error);
      }
    },
    [hydrateUserState]
  );

  const requestPasswordReset = useCallback(async (email: string): Promise<CreatedResetSession | null> => {
    const trimmed = email.trim();
    const encodedEmail = encodeURIComponent(trimmed);

    // Create a zero-PII cross-device sync session so an open desktop tab reacts
    // in real time when the user completes the reset on mobile (e.g. via Gmail).
    let resetSession: CreatedResetSession | null = null;
    try {
      resetSession = await createPasswordResetSession(trimmed);
    } catch {
      // Non-fatal: still allow the Firebase password reset email to send even if sync init fails
      resetSession = null;
    }

    const syncQuery = resetSession
      ? `&resetSession=${encodeURIComponent(resetSession.sessionId)}&resetToken=${encodeURIComponent(resetSession.syncKey)}`
      : "";
    const primaryUrl = `${window.location.origin}/login?reset=1&email=${encodedEmail}${syncQuery}`;
    const prodFallbackUrl = `https://coffee-day-mark.vercel.app/login?reset=1&email=${encodedEmail}${syncQuery}`;

    try {
      await retryOnAuthNetworkError(() =>
        sendPasswordResetEmail(auth, trimmed, {
          url: primaryUrl,
          handleCodeInApp: false,
        })
      );
      return resetSession;
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      if (code === "auth/unauthorized-continue-uri" || code === "auth/invalid-continue-uri") {
        // On dynamic preview domains not yet allowlisted, try the live production DAYMARK login URL first
        if (window.location.origin !== "https://coffee-day-mark.vercel.app") {
          try {
            await sendPasswordResetEmail(auth, trimmed, {
              url: prodFallbackUrl,
              handleCodeInApp: false,
            });
            return resetSession;
          } catch {
            /* fall through to bare sendPasswordResetEmail */
          }
        }
        try {
          clearActivePendingResetSession();
          await sendPasswordResetEmail(auth, trimmed);
          return null;
        } catch (fallbackError) {
          clearActivePendingResetSession();
          throw createAuthError(fallbackError);
        }
      }
      clearActivePendingResetSession();
      throw createAuthError(error);
    }
  }, []);

  const verifyResetCode = useCallback(async (oobCode: string) => {
    try {
      return await retryOnAuthNetworkError(() => verifyPasswordResetCode(auth, oobCode));
    } catch (error) {
      throw createAuthError(error);
    }
  }, []);

  const confirmNewPassword = useCallback(
    async (oobCode: string, newPassword: string) => {
      try {
        await retryOnAuthNetworkError(() => confirmPasswordReset(auth, oobCode, newPassword));
        // Clear any stale signed-in session so redirecting to /login lets the user
        // authenticate cleanly with their brand-new password instead of bouncing to /account.
        await forceInvalidateSession().catch(() => undefined);
      } catch (error) {
        throw createAuthError(error);
      }
    },
    [forceInvalidateSession]
  );

  const verifyEmailActionCode = useCallback(
    async (oobCode: string) => {
      const existing = inFlightVerifyCodeCalls.get(oobCode);
      if (existing) {
        await existing;
        return;
      }

      const task = (async () => {
        try {
          await retryOnAuthNetworkError(() => applyActionCode(auth, oobCode));
          if (auth.currentUser) {
            await reload(auth.currentUser).catch(() => undefined);
            await hydrateUserState(auth.currentUser, true, false).catch(() => undefined);
            setUser(auth.currentUser);
          }
        } catch (error) {
          inFlightVerifyCodeCalls.delete(oobCode);
          throw createAuthError(error);
        }
      })();

      inFlightVerifyCodeCalls.set(oobCode, task);
      await task;
    },
    [hydrateUserState]
  );

  const resendVerificationEmail = useCallback(async () => {
    const active = auth.currentUser;
    if (!active) throw new Error("Sign in first to resend verification.");
    try {
      await sendEmailVerification(active, {
        url: `${window.location.origin}/account?verified=1`,
      });
    } catch (error) {
      const code = (error as { code?: unknown })?.code;
      if (code === "auth/unauthorized-continue-uri" || code === "auth/invalid-continue-uri") {
        try {
          await sendEmailVerification(active);
          return;
        } catch (fallbackError) {
          throw createAuthError(fallbackError);
        }
      }
      throw createAuthError(error);
    }
  }, []);

  const refreshAuthUser = useCallback(async () => {
    const active = auth.currentUser;
    if (!active) return false;
    try {
      await retryOnAuthNetworkError(() => reload(active));
      const outcome = await hydrateUserState(active, true, false);
      if (outcome.invalidated) return false;
      const refreshedUser = auth.currentUser;
      setUser((prev) =>
        prev &&
        refreshedUser &&
        prev.uid === refreshedUser.uid &&
        prev.emailVerified === refreshedUser.emailVerified &&
        prev.displayName === refreshedUser.displayName
          ? prev
          : refreshedUser
      );
      return outcome.verified;
    } catch (error) {
      const classified = classifyInvalidAuthError(error);
      if (classified) {
        await forceInvalidateSession();
        return false;
      }
      throw new Error(formatFirebaseAuthError(error));
    }
  }, [hydrateUserState, forceInvalidateSession]);

  const logout = useCallback(async () => {
    await forceInvalidateSession();
  }, [forceInvalidateSession]);

  const updateProfileData = useCallback(
    async (patch: {
      displayName: string;
      phone: string;
      defaultPincode: string;
      coffeePreference?: "whole-bean" | "ground";
    }) => {
      if (!auth.currentUser) throw new Error("Please sign in first.");
      const email = auth.currentUser.email || profile?.email || "";
      await updateCustomerProfile(auth.currentUser.uid, { ...patch, email });
      if (patch.displayName.trim()) {
        await updateProfile(auth.currentUser, { displayName: patch.displayName.trim().slice(0, 100) }).catch(
          () => undefined
        );
      }
      setProfile((prev) =>
        prev
          ? { ...prev, ...patch }
          : {
              uid: auth.currentUser!.uid,
              email,
              displayName: patch.displayName,
              phone: patch.phone,
              defaultPincode: patch.defaultPincode,
              coffeePreference: patch.coffeePreference || "whole-bean",
            }
      );
    },
    [profile?.email]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        isVerified,
        isAdmin,
        profile,
        loginWithGoogle,
        loginWithEmail,
        signupWithEmail,
        requestPasswordReset,
        verifyResetCode,
        confirmNewPassword,
        verifyEmailActionCode,
        resendVerificationEmail,
        refreshAuthUser,
        verifyActiveAuthSession,
        forceInvalidateSession,
        logout,
        updateProfileData,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
