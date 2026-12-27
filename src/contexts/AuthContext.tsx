import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { AppView, EntryPortal, UserProfile, UserRole } from '../types';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  role: UserRole;
  isAdmin: boolean;
  intendedPortal: EntryPortal | null;
  setIntendedPortal: (portal: EntryPortal | null) => void;
  authReady: boolean;
  authError: string | null;
  clearAuthError: () => void;
  signInWithGoogle: (portal?: EntryPortal) => Promise<void>;
  signInWithEmail: (email: string, password: string, portal?: EntryPortal) => Promise<void>;
  signUpWithEmail: (displayName: string, email: string, password: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  setPresenceView: (view: AppView) => void;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function friendlyAuthError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication -> Sign-in method). Enable it there or continue with Google Sign-In.';
    case 'auth/popup-closed-by-user':
      return 'Sign-in window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by the browser. Allow popups for this site and try again.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    default:
      return error instanceof Error ? error.message : 'Authentication failed. Please try again.';
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [intendedPortal, setIntendedPortalState] = useState<EntryPortal | null>(() => {
    try {
      const saved = sessionStorage.getItem('wl_intended_portal');
      return saved === 'admin' || saved === 'worker' ? saved : null;
    } catch {
      return null;
    }
  });
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const setIntendedPortal = useCallback((portal: EntryPortal | null) => {
    setIntendedPortalState(portal);
    try {
      if (portal) {
        sessionStorage.setItem('wl_intended_portal', portal);
      } else {
        sessionStorage.removeItem('wl_intended_portal');
      }
    } catch {
      // Ignore storage access restrictions
    }
  }, []);
  const activeViewRef = useRef<AppView>('overview');
  const userRef = useRef<User | null>(null);
  const profileRef = useRef<UserProfile | null>(null);
  const roleRef = useRef<UserRole>('user');

  const writePresence = useCallback(
    async (
      targetUser: User,
      targetRole: UserRole,
      displayName: string,
      photoURL: string,
      status: 'online' | 'offline',
      activeView: AppView,
    ) => {
      const safeName = (displayName || targetUser.email?.split('@')[0] || 'Member').slice(0, 120);
      const safePhoto = photoURL && photoURL.startsWith('https://') ? photoURL.slice(0, 1000) : '';
      try {
        const ref = doc(db, 'presence', targetUser.uid);
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, {
            uid: targetUser.uid,
            displayName: safeName,
            photoURL: safePhoto,
            role: targetRole,
            status,
            activeView,
            lastSeen: serverTimestamp(),
          });
        } else {
          await updateDoc(ref, {
            displayName: safeName,
            photoURL: safePhoto,
            status,
            activeView,
            lastSeen: serverTimestamp(),
          });
        }
      } catch {
        // Presence writes should never crash the user session during unload/offline transitions
      }
    },
    [],
  );

  const syncUserDocuments = useCallback(
    async (firebaseUser: User): Promise<{ profile: UserProfile; admin: boolean }> => {
      const isBootstrap =
        firebaseUser.emailVerified && firebaseUser.email === BOOTSTRAPPED_ADMIN_EMAIL;

      let adminDocExists = false;
      try {
        const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
        adminDocExists = adminSnap.exists();
      } catch {
        adminDocExists = false;
      }

      const resolvedIsAdmin = isBootstrap || adminDocExists;
      const resolvedRole: UserRole = resolvedIsAdmin ? 'admin' : 'user';
      const fallbackName = (
        firebaseUser.displayName ||
        firebaseUser.email?.split('@')[0] ||
        'Member'
      ).slice(0, 120);
      const safePhoto =
        firebaseUser.photoURL && firebaseUser.photoURL.startsWith('https://')
          ? firebaseUser.photoURL.slice(0, 1000)
          : '';

      if (isBootstrap && !adminDocExists && firebaseUser.email) {
        try {
          await setDoc(doc(db, 'admins', firebaseUser.uid), {
            uid: firebaseUser.uid,
            email: firebaseUser.email.slice(0, 200),
            displayName: fallbackName,
            grantedBy: firebaseUser.uid,
            createdAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `admins/${firebaseUser.uid}`);
        }
      }

      const userDocRef = doc(db, 'users', firebaseUser.uid);
      let loadedProfile: UserProfile;

      try {
        const userSnap = await getDoc(userDocRef);
        if (!userSnap.exists()) {
          const newProfileData = {
            uid: firebaseUser.uid,
            email: (firebaseUser.email || '').slice(0, 200),
            displayName: fallbackName,
            photoURL: safePhoto,
            role: resolvedRole,
            bio: '',
            specialty: resolvedIsAdmin ? 'Workspace Administrator' : 'Freelancer',
            hourlyRate: 0,
            currency: 'USD' as const,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          await setDoc(userDocRef, newProfileData);
          loadedProfile = {
            uid: newProfileData.uid,
            email: newProfileData.email,
            displayName: newProfileData.displayName,
            photoURL: newProfileData.photoURL,
            role: resolvedRole,
            bio: '',
            specialty: newProfileData.specialty,
            hourlyRate: 0,
            currency: 'USD',
          };
        } else {
          const data = userSnap.data() as UserProfile;
          loadedProfile = { ...data, uid: firebaseUser.uid, role: resolvedRole };
          if (resolvedIsAdmin && data.role !== 'admin') {
            await updateDoc(userDocRef, {
              role: 'admin',
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `users/${firebaseUser.uid}`);
      }

      // Sync non-PII /directory entry
      try {
        const dirRef = doc(db, 'directory', firebaseUser.uid);
        const dirSnap = await getDoc(dirRef);
        if (!dirSnap.exists()) {
          await setDoc(dirRef, {
            uid: firebaseUser.uid,
            displayName: loadedProfile.displayName.slice(0, 120),
            photoURL:
              loadedProfile.photoURL && loadedProfile.photoURL.startsWith('https://')
                ? loadedProfile.photoURL.slice(0, 1000)
                : '',
            role: resolvedRole,
            specialty: (loadedProfile.specialty || '').slice(0, 120),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existingDir = dirSnap.data() as { role?: UserRole; displayName?: string };
          if (existingDir.role !== resolvedRole && resolvedIsAdmin) {
            await updateDoc(dirRef, {
              role: resolvedRole,
              updatedAt: serverTimestamp(),
            });
          }
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `directory/${firebaseUser.uid}`);
      }

      return { profile: loadedProfile, admin: resolvedIsAdmin };
    },
    [],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        userRef.current = null;
        profileRef.current = null;
        roleRef.current = 'user';
        setUser(null);
        setProfile(null);
        setIsAdmin(false);
        setAuthReady(true);
        return;
      }

      userRef.current = firebaseUser;
      setUser(firebaseUser);
      try {
        const { profile: syncedProfile, admin } = await syncUserDocuments(firebaseUser);
        profileRef.current = syncedProfile;
        roleRef.current = admin ? 'admin' : 'user';
        setProfile(syncedProfile);
        setIsAdmin(admin);
        setAuthError(null);
        await writePresence(
          firebaseUser,
          admin ? 'admin' : 'user',
          syncedProfile.displayName,
          syncedProfile.photoURL || '',
          'online',
          activeViewRef.current,
        );
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Failed to load workspace profile.');
      } finally {
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, [syncUserDocuments, writePresence]);

  // Real-time presence lifecycle (visibilitychange, pagehide, 90s heartbeat while visible)
  useEffect(() => {
    if (!authReady || !user) return;

    const sendStatus = (status: 'online' | 'offline') => {
      const current = userRef.current;
      const prof = profileRef.current;
      if (!current || !prof) return;
      void writePresence(
        current,
        roleRef.current,
        prof.displayName,
        prof.photoURL || '',
        status,
        activeViewRef.current,
      );
    };

    const handleVisibility = () => {
      sendStatus(document.visibilityState === 'visible' ? 'online' : 'offline');
    };

    const handleLeave = () => {
      sendStatus('offline');
    };

    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        sendStatus('online');
      }
    }, 90000);

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleLeave);
    window.addEventListener('beforeunload', handleLeave);

    return () => {
      window.clearInterval(heartbeat);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleLeave);
      window.removeEventListener('beforeunload', handleLeave);
    };
  }, [authReady, user, writePresence]);

  const setPresenceView = useCallback(
    (view: AppView) => {
      if (activeViewRef.current === view) return;
      activeViewRef.current = view;
      const current = userRef.current;
      const prof = profileRef.current;
      if (current && prof) {
        void writePresence(
          current,
          roleRef.current,
          prof.displayName,
          prof.photoURL || '',
          'online',
          view,
        );
      }
    },
    [writePresence],
  );

  const signInWithGoogle = useCallback(
    async (portal?: EntryPortal) => {
      setAuthError(null);
      if (portal) setIntendedPortal(portal);
      try {
        await signInWithPopup(auth, googleProvider);
      } catch (error) {
        setAuthError(friendlyAuthError(error));
      }
    },
    [setIntendedPortal],
  );

  const signInWithEmail = useCallback(
    async (email: string, password: string, portal?: EntryPortal) => {
      setAuthError(null);
      if (portal) setIntendedPortal(portal);
      try {
        await signInWithEmailAndPassword(auth, email.trim(), password);
      } catch (error) {
        setAuthError(friendlyAuthError(error));
        throw error;
      }
    },
    [setIntendedPortal],
  );

  const signUpWithEmail = useCallback(
    async (displayName: string, email: string, password: string) => {
      setAuthError(null);
      try {
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        const safeName = displayName.trim().slice(0, 120);
        if (safeName) {
          await updateProfile(cred.user, { displayName: safeName });
        }
        try {
          await sendEmailVerification(cred.user);
        } catch {
          // Non-blocking if email service is throttled
        }
      } catch (error) {
        setAuthError(friendlyAuthError(error));
        throw error;
      }
    },
    [],
  );

  const resendVerification = useCallback(async () => {
    if (!auth.currentUser) return;
    await sendEmailVerification(auth.currentUser);
  }, []);

  const logout = useCallback(async () => {
    const current = userRef.current;
    const prof = profileRef.current;
    if (current && prof) {
      await writePresence(
        current,
        roleRef.current,
        prof.displayName,
        prof.photoURL || '',
        'offline',
        activeViewRef.current,
      );
    }
    setIntendedPortal(null);
    await signOut(auth);
  }, [writePresence, setIntendedPortal]);

  const refreshProfile = useCallback(async () => {
    if (!auth.currentUser) return;
    const { profile: updated, admin } = await syncUserDocuments(auth.currentUser);
    profileRef.current = updated;
    roleRef.current = admin ? 'admin' : 'user';
    setProfile(updated);
    setIsAdmin(admin);
  }, [syncUserDocuments]);

  const getIdToken = useCallback(async (): Promise<string | null> => {
    if (!auth.currentUser) return null;
    try {
      return await auth.currentUser.getIdToken();
    } catch {
      return null;
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        role: isAdmin ? 'admin' : 'user',
        isAdmin,
        intendedPortal,
        setIntendedPortal,
        authReady,
        authError,
        clearAuthError: () => setAuthError(null),
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        resendVerification,
        logout,
        refreshProfile,
        setPresenceView,
        getIdToken,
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
