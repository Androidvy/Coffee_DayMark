import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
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
  updateCustomerProfile,
  type CustomerProfile,
} from "../services/firebaseStore";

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
  requestPasswordReset: (email: string) => Promise<void>;
  verifyResetCode: (oobCode: string) => Promise<string>;
  confirmNewPassword: (oobCode: string, newPassword: string) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshAuthUser: () => Promise<boolean>;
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
      return "Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). You can enable it there or use Google Sign-In immediately.";
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead.";
    case "auth/invalid-email":
      return "Please enter a valid email address.";
    case "auth/weak-password":
      return "Password must be at least 6 characters long.";
    case "auth/invalid-credential":
    case "auth/user-not-found":
    case "auth/wrong-password":
      return "Incorrect email or password. Please check your credentials and try again.";
    case "auth/popup-closed-by-user":
      return "Sign-in popup was closed before completing authentication.";
    case "auth/popup-blocked":
      return "Your browser blocked the sign-in popup. Please allow popups for this site and try again.";
    case "auth/too-many-requests":
      return "Too many attempts. Please wait a moment before trying again.";
    case "auth/expired-action-code":
    case "auth/invalid-action-code":
      return "This password reset link is invalid or has expired. Please request a new reset email.";
    default:
      return error instanceof Error ? error.message : "Authentication failed. Please try again.";
  }
}

async function ensureFreshVerifiedToken(currentUser: User, forceRefresh = false): Promise<boolean> {
  if (!currentUser.emailVerified) return false;
  try {
    if (forceRefresh) {
      await currentUser.getIdToken(true);
    }
    const tokenRes = await currentUser.getIdTokenResult();
    if (tokenRes.claims.email_verified === true) {
      return true;
    }
    await currentUser.getIdToken(true);
    const refreshedRes = await currentUser.getIdTokenResult();
    return refreshedRes.claims.email_verified === true;
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isVerified, setIsVerified] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<CustomerProfile | null>(null);

  const hydrateUserState = useCallback(
    async (currentUser: User | null, forceTokenRefresh = false): Promise<boolean> => {
      if (!currentUser) {
        setProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        return false;
      }

      const tokenVerified = await ensureFreshVerifiedToken(currentUser, forceTokenRefresh);
      if (!tokenVerified) {
        setProfile(null);
        setIsAdmin(false);
        setIsVerified(false);
        return false;
      }

      try {
        const [prof, adminFlag] = await Promise.all([
          ensureUserProfile(currentUser),
          checkAdminAccess(currentUser),
        ]);
        setProfile(prof);
        setIsAdmin(adminFlag);
        setIsVerified(true);
        return true;
      } catch {
        setIsAdmin(false);
        setIsVerified(false);
        return false;
      }
    },
    []
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      await hydrateUserState(nextUser, false);
      setAuthReady(true);
    });
    return unsubscribe;
  }, [hydrateUserState]);

  const loginWithGoogle = useCallback(async () => {
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setUser(cred.user);
      await hydrateUserState(cred.user, false);
      return cred.user;
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, [hydrateUserState]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        setUser(cred.user);
        await hydrateUserState(cred.user, false);
        return cred.user;
      } catch (error) {
        throw new Error(formatFirebaseAuthError(error));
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
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        if (displayName.trim()) {
          await updateProfile(cred.user, { displayName: displayName.trim().slice(0, 100) });
        }
        await sendEmailVerification(cred.user).catch(() => undefined);
        setUser(cred.user);
        await hydrateUserState(cred.user, false);
        return cred.user;
      } catch (error) {
        throw new Error(formatFirebaseAuthError(error));
      }
    },
    [hydrateUserState]
  );

  const requestPasswordReset = useCallback(async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email.trim(), {
        url: `${window.location.origin}/login`,
      });
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, []);

  const verifyResetCode = useCallback(async (oobCode: string) => {
    try {
      return await verifyPasswordResetCode(auth, oobCode);
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, []);

  const confirmNewPassword = useCallback(async (oobCode: string, newPassword: string) => {
    try {
      await confirmPasswordReset(auth, oobCode, newPassword);
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error("Sign in first to resend verification.");
    try {
      await sendEmailVerification(auth.currentUser);
    } catch (error) {
      throw new Error(formatFirebaseAuthError(error));
    }
  }, []);

  const refreshAuthUser = useCallback(async () => {
    const active = auth.currentUser;
    if (!active) return false;
    await reload(active);
    const verified = await hydrateUserState(active, true);
    setUser(auth.currentUser);
    return verified;
  }, [hydrateUserState]);

  const logout = useCallback(async () => {
    await signOut(auth);
    setUser(null);
    setProfile(null);
    setIsAdmin(false);
    setIsVerified(false);
  }, []);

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
        resendVerificationEmail,
        refreshAuthUser,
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
