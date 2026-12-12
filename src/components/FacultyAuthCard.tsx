import { useEffect, useState } from 'react';
import {
  AlertCircle,
  KeyRound,
  Loader2,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  getFacultyByCode,
  getFacultyPrivateContact,
  listDepartments,
  registerFacultyAccount,
} from '../services/firestoreService';
import type { AuthFormMode } from '../context/AuthContext';
import type { Department, FacultyMember } from '../types/attendance';

interface Props {
  uid: string;
  defaultEmail: string;
  defaultName: string;
  isAdmin: boolean;
  hasStudentProfile: boolean;
  defaultFacultyCode?: string;
  initialMode?: AuthFormMode;
  onSignedIn: (faculty: FacultyMember) => Promise<void>;
  onSignedUp?: (facultyCode: string) => Promise<void>;
}

function parseFriendlyError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string };
    if (parsed.error) return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
  } catch {
    // plain text error
  }
  return raw || fallback;
}

export function FacultyAuthCard({
  uid,
  defaultEmail,
  defaultName,
  isAdmin,
  hasStudentProfile,
  defaultFacultyCode = '',
  initialMode = 'signin',
  onSignedIn,
  onSignedUp,
}: Props) {
  const [mode, setMode] = useState<AuthFormMode>(initialMode);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loadingDepts, setLoadingDepts] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Sign In state
  const [loginFacultyId, setLoginFacultyId] = useState(defaultFacultyCode);
  const [loginPassword, setLoginPassword] = useState('');

  // Sign Up state
  const [fullName, setFullName] = useState(defaultName);
  const [facultyCode, setFacultyCode] = useState('');
  const [email, setEmail] = useState(defaultEmail);
  const [departmentId, setDepartmentId] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (defaultFacultyCode && !loginFacultyId) {
      setLoginFacultyId(defaultFacultyCode);
    }
  }, [defaultFacultyCode, loginFacultyId]);

  useEffect(() => {
    const loadDepts = async () => {
      try {
        const list = await listDepartments();
        setDepartments(list);
        if (list[0]) setDepartmentId(list[0].id);
      } catch (err) {
        setError(parseFriendlyError(err, 'Could not load departments.'));
      } finally {
        setLoadingDepts(false);
      }
    };
    void loadDepts();
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanCode = loginFacultyId.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
      setError('Enter a valid Faculty ID (3–32 characters, e.g., FAC101).');
      return;
    }
    if (loginPassword.length < 6) {
      setError('Enter your password (minimum 6 characters).');
      return;
    }

    setBusy(true);
    try {
      const faculty = await getFacultyByCode(cleanCode);
      if (!faculty) {
        throw new Error(
          `No faculty profile found for ID ${cleanCode}. Switch to Sign Up to create a new Faculty account.`,
        );
      }
      if (faculty.status !== 'ACTIVE') {
        throw new Error(`Faculty account ${cleanCode} is currently ${faculty.status}. Contact Admin.`);
      }

      if (!isAdmin && faculty.uid && faculty.uid !== uid) {
        throw new Error(
          `Faculty ID ${cleanCode} is bound to another Google identity. Sign in with that faculty member's Google account or ask Admin to relink UID.`,
        );
      }

      const contact = await getFacultyPrivateContact(faculty.id);
      if (!contact?.passwordHash) {
        throw new Error(
          `Faculty ID ${cleanCode} does not have a password configured yet. Ask Admin to set a password in Users & Biometrics, or sign up a new Faculty ID.`,
        );
      }

      const res = await authFetch('/api/auth/verify-password', {
        method: 'POST',
        body: JSON.stringify({
          password: loginPassword,
          passwordHash: contact.passwordHash,
        }),
      });
      const json = (await res.json()) as { valid?: boolean; error?: string };
      if (!res.ok || !json.valid) {
        throw new Error(json.error || 'Incorrect Faculty ID or password.');
      }

      await onSignedIn(faculty);
    } catch (err) {
      setError(parseFriendlyError(err, 'Faculty sign-in failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    if (hasStudentProfile && !isAdmin) {
      setError(
        'This Google account is already registered as a Student. Use a dedicated faculty Google account to sign up as Faculty.',
      );
      return;
    }

    const cleanCode = facultyCode.trim().toUpperCase();
    const cleanName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();

    if (!/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
      setError('Unique Faculty ID must be 3–32 uppercase letters, numbers, hyphens, or underscores (e.g. FAC101).');
      return;
    }
    if (cleanName.length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
      setError('Enter a valid institutional email address.');
      return;
    }
    if (!departmentId) {
      setError('Select your department.');
      return;
    }
    if (regPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const hashRes = await authFetch('/api/auth/hash-password', {
        method: 'POST',
        body: JSON.stringify({ password: regPassword }),
      });
      const hashJson = (await hashRes.json()) as { passwordHash?: string; error?: string };
      if (!hashRes.ok || !hashJson.passwordHash) {
        throw new Error(hashJson.error || 'Could not secure password.');
      }

      await registerFacultyAccount({
        uid,
        facultyCode: cleanCode,
        fullName: cleanName,
        email: cleanEmail,
        departmentId,
        passwordHash: hashJson.passwordHash,
      });

      if (onSignedUp) {
        await onSignedUp(cleanCode);
      }
      setLoginFacultyId(cleanCode);
      setLoginPassword('');
      setRegPassword('');
      setRegConfirmPassword('');
      setMode('signin');
      setNotice(
        `Faculty account ${cleanCode} created! Please sign in below with your Faculty ID and password.`,
      );
    } catch (err) {
      setError(parseFriendlyError(err, 'Faculty sign-up failed.'));
    } finally {
      setBusy(false);
    }
  };

  if (loadingDepts) {
    return (
      <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-8 flex items-center justify-center gap-3 text-sm text-slate-300 max-w-xl mx-auto">
        <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        <span>Loading faculty portal...</span>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-6 max-w-xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
            Faculty Portal Access
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Sign in with your unique Faculty ID &amp; password, or sign up to register a new faculty profile.
          </p>
        </div>

        <div className="flex rounded-xl bg-[#0B1325] border border-slate-800 p-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              setMode('signin');
              setError(null);
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
              mode === 'signin'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('signup');
              setError(null);
              setNotice(null);
            }}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
              mode === 'signup'
                ? 'bg-blue-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            Sign Up
          </button>
        </div>
      </div>

      {hasStudentProfile && !isAdmin && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            You are currently signed in with a Student Google account. Student accounts cannot self-register for Faculty privileges. Sign out and sign in with a faculty Google account.
          </span>
        </div>
      )}

      {notice && (
        <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {mode === 'signin' ? (
        <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
          <label className="space-y-1.5 text-xs block">
            <span className="text-slate-300 font-medium block">Unique Faculty ID</span>
            <input
              type="text"
              required
              value={loginFacultyId}
              onChange={(e) => setLoginFacultyId(e.target.value.toUpperCase())}
              placeholder="FAC101"
              pattern="^[A-Za-z0-9_\-]+$"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 font-mono text-sm focus:outline-none focus:border-blue-500"
            />
          </label>

          <label className="space-y-1.5 text-xs block">
            <span className="text-slate-300 font-medium block">Faculty Password</span>
            <input
              type="password"
              required
              minLength={6}
              value={loginPassword}
              onChange={(e) => setLoginPassword(e.target.value)}
              placeholder="Enter your password"
              className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
            Sign In to Faculty Console
          </button>

          <p className="text-xs text-slate-400 text-center">
            New faculty member?{' '}
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
                setNotice(null);
              }}
              className="text-blue-400 hover:underline font-medium"
            >
              Sign Up with a Faculty ID &amp; Password
            </button>
          </p>
        </form>
      ) : departments.length === 0 ? (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1.5">
          <p className="font-semibold">Departments Not Configured Yet</p>
          <p>
            Ask your Administrator to initialize departments from Admin → Overview or Rooms &amp; Beacons before signing up a new faculty account.
          </p>
        </div>
      ) : (
        <form onSubmit={(e) => void handleRegister(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Full Name</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Dr. Meera Nair"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Unique Faculty ID</span>
              <input
                type="text"
                required
                value={facultyCode}
                onChange={(e) => setFacultyCode(e.target.value.toUpperCase())}
                placeholder="FAC101"
                pattern="^[A-Za-z0-9_\-]+$"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 font-mono text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Institutional Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="faculty@college.edu"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Department</span>
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.departmentCode} · {d.departmentName}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Password (scrypt hashed)</span>
              <input
                type="password"
                required
                minLength={6}
                value={regPassword}
                onChange={(e) => setRegPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Confirm Password</span>
              <input
                type="password"
                required
                minLength={6}
                value={regConfirmPassword}
                onChange={(e) => setRegConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={busy || (hasStudentProfile && !isAdmin)}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            Sign Up &amp; Create Faculty Account
          </button>

          <p className="text-xs text-slate-400 text-center">
            Already have a faculty ID?{' '}
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className="text-blue-400 hover:underline font-medium"
            >
              Sign In with Faculty ID &amp; Password
            </button>
          </p>
        </form>
      )}
    </div>
  );
}
