import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  auth,
  consumeRedirectSignIn,
  formatFirebaseAuthError,
  logOut,
  signInWithGoogle,
} from '../lib/firebase';
import {
  bootstrapInitialAdmin,
  getFacultyById,
  getStudentById,
  resolveUserRoles,
} from '../services/firestoreService';
import type {
  FacultyMember,
  ServerTimeInfo,
  StudentRecord,
  UserRole,
} from '../types/attendance';

export type AuthFormMode = 'signin' | 'signup';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  loadingRole: boolean;
  isAdmin: boolean;
  adminBootstrapClaimed: boolean;
  facultyId: string | null;
  studentId: string | null;
  studentProfile: StudentRecord | null;
  facultyProfile: FacultyMember | null;
  studentSessionUnlocked: boolean;
  facultySessionUnlocked: boolean;
  studentAuthPending: boolean;
  facultyAuthPending: boolean;
  studentAuthMode: AuthFormMode;
  setStudentAuthMode: (mode: AuthFormMode) => void;
  facultyAuthMode: AuthFormMode;
  setFacultyAuthMode: (mode: AuthFormMode) => void;
  activePortal: UserRole;
  setActivePortal: (role: UserRole) => void;
  serverTime: ServerTimeInfo | null;
  signingIn: boolean;
  authError: string | null;
  clearAuthError: () => void;
  refreshProfile: () => Promise<void>;
  refreshServerTime: () => Promise<void>;
  claimInitialAdmin: () => Promise<void>;
  activateStudentSession: (student: StudentRecord) => void;
  lockStudentSession: () => void;
  activateFacultySession: (faculty: FacultyMember) => void;
  lockFacultySession: () => void;
  loginWithGoogle: (targetPortal?: UserRole, initialAuthMode?: AuthFormMode) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingRole, setLoadingRole] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminBootstrapClaimed, setAdminBootstrapClaimed] = useState(true);
  const [facultyId, setFacultyId] = useState<string | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [studentProfile, setStudentProfile] = useState<StudentRecord | null>(null);
  const [facultyProfile, setFacultyProfile] = useState<FacultyMember | null>(null);
  const [studentSessionUnlocked, setStudentSessionUnlocked] = useState(false);
  const [facultySessionUnlocked, setFacultySessionUnlocked] = useState(false);
  const [studentAuthPending, setStudentAuthPending] = useState(false);
  const [facultyAuthPending, setFacultyAuthPending] = useState(false);
  const [studentAuthMode, setStudentAuthMode] = useState<AuthFormMode>('signin');
  const [facultyAuthMode, setFacultyAuthMode] = useState<AuthFormMode>('signin');
  const [activePortal, setActivePortal] = useState<UserRole>('student');
  const [serverTime, setServerTime] = useState<ServerTimeInfo | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const requestedPortalRef = useRef<UserRole | null>(null);
  const requestedAuthModeRef = useRef<AuthFormMode | null>(null);
  const activeStudentIdRef = useRef<string | null>(null);
  const activeFacultyIdRef = useRef<string | null>(null);
  const studentUnlockedRef = useRef(false);
  const facultyUnlockedRef = useRef(false);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const refreshServerTime = useCallback(async () => {
    try {
      const res = await fetch('/api/time/server');
      if (res.ok) {
        const data = (await res.json()) as ServerTimeInfo;
        setServerTime(data);
      }
    } catch {
      // ignore transient time sync error
    }
  }, []);

  const loadRoles = useCallback(async (u: User | null, preserveSession = false) => {
    if (!u) {
      setIsAdmin(false);
      setAdminBootstrapClaimed(true);
      setFacultyId(null);
      setStudentId(null);
      setStudentProfile(null);
      setFacultyProfile(null);
      setStudentSessionUnlocked(false);
      setFacultySessionUnlocked(false);
      setStudentAuthPending(false);
      setFacultyAuthPending(false);
      activeStudentIdRef.current = null;
      activeFacultyIdRef.current = null;
      studentUnlockedRef.current = false;
      facultyUnlockedRef.current = false;
      return;
    }

    // Clear any legacy auto-unlock sessionStorage entries so portals always gate with Sign In / Sign Up first
    try {
      window.sessionStorage.removeItem(`vc_stu_unlocked_${u.uid}`);
      window.sessionStorage.removeItem(`vc_fac_unlocked_${u.uid}`);
    } catch {
      // ignore storage errors
    }

    if (!preserveSession) {
      setLoadingRole(true);
    }

    try {
      const resolved = await resolveUserRoles(u.uid, u.email, u.displayName);
      setIsAdmin(resolved.isAdmin);
      setAdminBootstrapClaimed(resolved.adminBootstrapClaimed);

      if (preserveSession) {
        if (studentUnlockedRef.current && activeStudentIdRef.current) {
          const refreshedStu = await getStudentById(activeStudentIdRef.current).catch(() => null);
          if (refreshedStu) {
            setStudentId(refreshedStu.id);
            setStudentProfile(refreshedStu);
          }
        } else {
          setStudentId(resolved.studentId);
          setStudentProfile(resolved.studentProfile);
        }

        if (facultyUnlockedRef.current && activeFacultyIdRef.current) {
          const refreshedFac = await getFacultyById(activeFacultyIdRef.current).catch(() => null);
          if (refreshedFac) {
            setFacultyId(refreshedFac.id);
            setFacultyProfile(refreshedFac);
          }
        } else {
          setFacultyId(resolved.facultyId);
          setFacultyProfile(resolved.facultyProfile);
        }
        return;
      }

      let pendingPortal = requestedPortalRef.current;
      let pendingAuthMode = requestedAuthModeRef.current;
      requestedPortalRef.current = null;
      requestedAuthModeRef.current = null;

      try {
        if (!pendingPortal) {
          const storedPortal = window.sessionStorage.getItem('vc_pending_portal') as UserRole | null;
          if (storedPortal === 'student' || storedPortal === 'faculty' || storedPortal === 'admin') {
            pendingPortal = storedPortal;
          }
        }
        if (!pendingAuthMode) {
          const storedMode = window.sessionStorage.getItem('vc_pending_auth_mode') as AuthFormMode | null;
          if (storedMode === 'signin' || storedMode === 'signup') {
            pendingAuthMode = storedMode;
          }
        }
        window.sessionStorage.removeItem('vc_pending_portal');
        window.sessionStorage.removeItem('vc_pending_auth_mode');
      } catch {
        // ignore storage errors
      }

      setStudentId(resolved.studentId);
      setStudentProfile(resolved.studentProfile);
      setFacultyId(resolved.facultyId);
      setFacultyProfile(resolved.facultyProfile);

      // Fresh Google auth / page load always starts Student & Faculty portals locked on Sign In / Sign Up
      activeStudentIdRef.current = null;
      activeFacultyIdRef.current = null;
      studentUnlockedRef.current = false;
      facultyUnlockedRef.current = false;
      setStudentSessionUnlocked(false);
      setFacultySessionUnlocked(false);

      if (pendingPortal === 'student') {
        if (pendingAuthMode) {
          setStudentAuthMode(pendingAuthMode);
          setStudentAuthPending(true);
        } else {
          setStudentAuthPending(false);
        }
        setActivePortal('student');
        return;
      }

      if (pendingPortal === 'faculty') {
        if (pendingAuthMode) {
          setFacultyAuthMode(pendingAuthMode);
          setFacultyAuthPending(true);
        } else {
          setFacultyAuthPending(false);
        }
        setActivePortal('faculty');
        return;
      }

      if (pendingPortal === 'admin') {
        if (resolved.isAdmin) {
          setActivePortal('admin');
        } else if (resolved.facultyId) {
          setActivePortal('faculty');
        } else {
          setActivePortal('student');
        }
      } else if (resolved.isAdmin) {
        setActivePortal('admin');
      } else if (resolved.facultyId && !resolved.studentId) {
        setActivePortal('faculty');
      } else {
        setActivePortal('student');
      }
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Unable to load user permissions.';
      try {
        const parsed = JSON.parse(msg) as { error?: string; path?: string };
        if (parsed.error) msg = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
      } catch {
        // plain string
      }
      setAuthError(msg);
    } finally {
      if (!preserveSession) {
        setLoadingRole(false);
      }
    }
  }, []);

  useEffect(() => {
    void refreshServerTime();
    const timer = window.setInterval(() => {
      void refreshServerTime();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [refreshServerTime]);

  useEffect(() => {
    void consumeRedirectSignIn().catch((err) => {
      setAuthError(err instanceof Error ? err.message : formatFirebaseAuthError(err));
    });
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
      if (u) {
        setAuthError(null);
      }
      void loadRoles(u);
    });
    return unsub;
  }, [loadRoles]);

  const refreshProfile = useCallback(async () => {
    await loadRoles(auth.currentUser, true);
  }, [loadRoles]);

  const claimInitialAdmin = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) throw new Error('Must be signed in.');
    setAuthError(null);
    try {
      await bootstrapInitialAdmin(current.uid, current.email || '', current.displayName);
      await loadRoles(current, true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not provision initial administrator role.');
    }
  }, [loadRoles]);

  const activateStudentSession = useCallback((student: StudentRecord) => {
    activeStudentIdRef.current = student.id;
    studentUnlockedRef.current = true;
    setStudentId(student.id);
    setStudentProfile(student);
    setStudentSessionUnlocked(true);
    setStudentAuthPending(false);
    setActivePortal('student');
  }, []);

  const lockStudentSession = useCallback(() => {
    activeStudentIdRef.current = null;
    studentUnlockedRef.current = false;
    setStudentSessionUnlocked(false);
    setStudentAuthPending(false);
    setStudentAuthMode('signin');
  }, []);

  const activateFacultySession = useCallback((faculty: FacultyMember) => {
    activeFacultyIdRef.current = faculty.id;
    facultyUnlockedRef.current = true;
    setFacultyId(faculty.id);
    setFacultyProfile(faculty);
    setFacultySessionUnlocked(true);
    setFacultyAuthPending(false);
    setActivePortal('faculty');
  }, []);

  const lockFacultySession = useCallback(() => {
    activeFacultyIdRef.current = null;
    facultyUnlockedRef.current = false;
    setFacultySessionUnlocked(false);
    setFacultyAuthPending(false);
    setFacultyAuthMode('signin');
  }, []);

  const loginWithGoogle = useCallback(
    async (targetPortal?: UserRole, initialAuthMode?: AuthFormMode) => {
      setAuthError(null);
      if (targetPortal) {
        requestedPortalRef.current = targetPortal;
      }
      if (initialAuthMode) {
        requestedAuthModeRef.current = initialAuthMode;
        if (targetPortal === 'student') {
          setStudentAuthMode(initialAuthMode);
        } else if (targetPortal === 'faculty') {
          setFacultyAuthMode(initialAuthMode);
        }
      }
      try {
        if (targetPortal) {
          window.sessionStorage.setItem('vc_pending_portal', targetPortal);
        } else {
          window.sessionStorage.removeItem('vc_pending_portal');
        }
        if (initialAuthMode) {
          window.sessionStorage.setItem('vc_pending_auth_mode', initialAuthMode);
        } else {
          window.sessionStorage.removeItem('vc_pending_auth_mode');
        }
      } catch {
        // ignore storage errors
      }
      setSigningIn(true);
      try {
        await signInWithGoogle();
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : formatFirebaseAuthError(err));
      } finally {
        setSigningIn(false);
      }
    },
    [],
  );

  const logout = useCallback(async () => {
    setAuthError(null);
    requestedPortalRef.current = null;
    requestedAuthModeRef.current = null;
    activeStudentIdRef.current = null;
    activeFacultyIdRef.current = null;
    studentUnlockedRef.current = false;
    facultyUnlockedRef.current = false;
    setStudentSessionUnlocked(false);
    setFacultySessionUnlocked(false);
    setStudentAuthPending(false);
    setFacultyAuthPending(false);
    try {
      window.sessionStorage.removeItem('vc_pending_portal');
      window.sessionStorage.removeItem('vc_pending_auth_mode');
    } catch {
      // ignore
    }
    await logOut();
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        loadingRole,
        isAdmin,
        adminBootstrapClaimed,
        facultyId,
        studentId,
        studentProfile,
        facultyProfile,
        studentSessionUnlocked,
        facultySessionUnlocked,
        studentAuthPending,
        facultyAuthPending,
        studentAuthMode,
        setStudentAuthMode,
        facultyAuthMode,
        setFacultyAuthMode,
        activePortal,
        setActivePortal,
        serverTime,
        signingIn,
        authError,
        clearAuthError,
        refreshProfile,
        refreshServerTime,
        claimInitialAdmin,
        activateStudentSession,
        lockStudentSession,
        activateFacultySession,
        lockFacultySession,
        loginWithGoogle,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
