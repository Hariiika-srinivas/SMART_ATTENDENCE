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
  getStudentByUsn,
  getStudentPrivateContact,
  listClasses,
  listDepartments,
  registerStudentRecord,
  setStudentPassword,
} from '../services/firestoreService';
import type { AuthFormMode } from '../context/AuthContext';
import type { ClassSection, Department, StudentRecord } from '../types/attendance';

interface Props {
  uid: string;
  defaultEmail: string;
  defaultName: string;
  isAdmin: boolean;
  defaultUsn?: string;
  initialMode?: AuthFormMode;
  onSignedIn: (student: StudentRecord) => Promise<void>;
  onSignedUp: (usn: string) => Promise<void>;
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

export function StudentAuthCard({
  uid,
  defaultEmail,
  defaultName,
  isAdmin,
  defaultUsn = '',
  initialMode = 'signin',
  onSignedIn,
  onSignedUp,
}: Props) {
  const [mode, setMode] = useState<AuthFormMode>(initialMode);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [classes, setClasses] = useState<ClassSection[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Sign In state
  const [loginUsn, setLoginUsn] = useState(defaultUsn);
  const [loginPassword, setLoginPassword] = useState('');
  const [needsInitialPasswordFor, setNeedsInitialPasswordFor] = useState<StudentRecord | null>(null);
  const [setupPassword, setSetupPassword] = useState('');

  // Sign Up state
  const [fullName, setFullName] = useState(defaultName);
  const [usn, setUsn] = useState('');
  const [email, setEmail] = useState(defaultEmail);
  const [phone, setPhone] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [classId, setClassId] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (defaultUsn && !loginUsn) {
      setLoginUsn(defaultUsn);
    }
  }, [defaultUsn, loginUsn]);

  useEffect(() => {
    const load = async () => {
      try {
        const [depts, cls] = await Promise.all([listDepartments(), listClasses()]);
        setDepartments(depts);
        setClasses(cls);
        if (depts.length > 0) {
          const initialDept = depts[0].id;
          setDepartmentId(initialDept);
          const matchingCls = cls.find((c) => c.departmentId === initialDept) || cls[0];
          if (matchingCls) setClassId(matchingCls.id);
        } else if (cls.length > 0) {
          setClassId(cls[0].id);
        }
      } catch (err) {
        setError(parseFriendlyError(err, 'Could not load department catalog.'));
      } finally {
        setLoadingCatalog(false);
      }
    };
    void load();
  }, []);

  const filteredClasses = classes.filter(
    (c) => !departmentId || c.departmentId === departmentId,
  );

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setNeedsInitialPasswordFor(null);

    const cleanUsn = loginUsn.trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,32}$/.test(cleanUsn)) {
      setError('Enter a valid Unique USN (3–32 characters, e.g., 1BI23CS045).');
      return;
    }
    if (loginPassword.length < 6) {
      setError('Enter your password (minimum 6 characters).');
      return;
    }

    setBusy(true);
    try {
      const student = await getStudentByUsn(cleanUsn);
      if (!student) {
        throw new Error(
          `No student profile found for USN ${cleanUsn}. Switch to Sign Up to create a student account.`,
        );
      }
      if (student.status !== 'ACTIVE') {
        throw new Error(`Student account ${cleanUsn} is currently ${student.status}. Contact Admin.`);
      }
      if (!isAdmin && student.uid && student.uid !== uid) {
        throw new Error(
          `USN ${cleanUsn} is linked to a different Google identity. Sign in with that student's Google account or ask Admin to update UID.`,
        );
      }

      const contact = await getStudentPrivateContact(student.id);
      if (!contact?.passwordHash) {
        if (student.uid === uid || isAdmin) {
          setNeedsInitialPasswordFor(student);
          throw new Error(
            `Account ${cleanUsn} does not have a password set yet. Set a password below to finish enabling Student Sign In.`,
          );
        }
        throw new Error(
          `Account ${cleanUsn} does not have a password configured yet. Contact Admin.`,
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
        throw new Error(json.error || 'Incorrect USN or password.');
      }

      await onSignedIn(student);
    } catch (err) {
      setError(parseFriendlyError(err, 'Student sign-in failed.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSetInitialPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!needsInitialPasswordFor) return;
    if (setupPassword.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const hashRes = await authFetch('/api/auth/hash-password', {
        method: 'POST',
        body: JSON.stringify({ password: setupPassword }),
      });
      const hashJson = (await hashRes.json()) as { passwordHash?: string; error?: string };
      if (!hashRes.ok || !hashJson.passwordHash) {
        throw new Error(hashJson.error || 'Failed to secure password.');
      }
      await setStudentPassword(needsInitialPasswordFor.id, hashJson.passwordHash);
      const targetStudent = needsInitialPasswordFor;
      setNeedsInitialPasswordFor(null);
      setSetupPassword('');
      setLoginPassword('');
      setNotice(`Password saved for ${targetStudent.usn}. Sign in with your new password.`);
    } catch (err) {
      setError(parseFriendlyError(err, 'Could not set password.'));
    } finally {
      setBusy(false);
    }
  };

  const handleSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanUsn = usn.trim().toUpperCase();
    const cleanName = fullName.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (!cleanUsn || !cleanName || !cleanEmail || !cleanPhone || !departmentId || !classId) {
      setError('Please complete all required registration fields.');
      return;
    }
    if (cleanName.length < 2) {
      setError('Full name must be at least 2 characters.');
      return;
    }
    if (!/^[A-Z0-9_-]{3,32}$/.test(cleanUsn)) {
      setError('USN must be 3–32 uppercase letters, numbers, hyphens, or underscores.');
      return;
    }
    if (!cleanEmail.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    if (cleanPhone.length < 7 || cleanPhone.length > 24) {
      setError('Phone number must be between 7 and 24 characters.');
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
        throw new Error(hashJson.error || 'Failed to secure password.');
      }

      await registerStudentRecord({
        uid,
        usn: cleanUsn,
        fullName: cleanName,
        email: cleanEmail,
        phone: cleanPhone,
        departmentId,
        classId,
        passwordHash: hashJson.passwordHash,
      });

      await onSignedUp(cleanUsn);
      setLoginUsn(cleanUsn);
      setLoginPassword('');
      setRegPassword('');
      setRegConfirmPassword('');
      setMode('signin');
      setNotice(`Student account ${cleanUsn} created! Please sign in below with your USN and password.`);
    } catch (err) {
      setError(parseFriendlyError(err, 'Student sign-up failed.'));
    } finally {
      setBusy(false);
    }
  };

  if (loadingCatalog) {
    return (
      <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-8 flex items-center justify-center gap-3 text-sm text-slate-300 max-w-2xl mx-auto">
        <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        <span>Loading student portal...</span>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-6 max-w-2xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-400" />
            Student Portal Access
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Sign in with your Unique USN &amp; password, or sign up to register your student profile.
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
              setNeedsInitialPasswordFor(null);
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
        <div className="space-y-4">
          <form onSubmit={(e) => void handleSignIn(e)} className="space-y-4">
            <label className="space-y-1.5 text-xs block">
              <span className="text-slate-300 font-medium block">Unique USN</span>
              <input
                type="text"
                required
                value={loginUsn}
                onChange={(e) => setLoginUsn(e.target.value.toUpperCase())}
                placeholder="1BI23CS045"
                pattern="^[A-Za-z0-9_\-]+$"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 font-mono text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs block">
              <span className="text-slate-300 font-medium block">Student Password</span>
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
              Sign In to Student Dashboard
            </button>

            <p className="text-xs text-slate-400 text-center">
              New student?{' '}
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError(null);
                  setNotice(null);
                }}
                className="text-blue-400 hover:underline font-medium"
              >
                Sign Up with your USN &amp; Password
              </button>
            </p>
          </form>

          {needsInitialPasswordFor && (
            <form
              onSubmit={(e) => void handleSetInitialPassword(e)}
              className="p-4 rounded-xl bg-[#0B1325] border border-amber-500/40 space-y-3"
            >
              <p className="text-xs font-semibold text-amber-200">
                Set Password for {needsInitialPasswordFor.usn}
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="password"
                  required
                  minLength={6}
                  value={setupPassword}
                  onChange={(e) => setSetupPassword(e.target.value)}
                  placeholder="Create password (min 6 characters)"
                  className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#111C33] border border-slate-700 text-xs text-white"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="min-h-[40px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
                >
                  Save Password
                </button>
              </div>
            </form>
          )}
        </div>
      ) : departments.length === 0 || classes.length === 0 ? (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-2">
          <div className="flex items-center gap-2 text-amber-300 text-sm font-semibold">
            <AlertCircle className="w-4 h-4" />
            <span>Campus Catalog Pending Setup</span>
          </div>
          <p className="text-xs text-amber-100/90 leading-relaxed">
            No departments or class sections have been configured yet. An administrator must initialize departments and class sections before new students can sign up.
          </p>
        </div>
      ) : (
        <form onSubmit={(e) => void handleSignUp(e)} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Full Name</span>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Rahul Kumar"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Unique USN</span>
              <input
                type="text"
                required
                value={usn}
                onChange={(e) => setUsn(e.target.value.toUpperCase())}
                placeholder="1BI23CS045"
                pattern="^[A-Za-z0-9_\-]+$"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 font-mono text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Phone Number</span>
              <input
                type="tel"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 9876543210"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 font-mono text-sm focus:outline-none focus:border-blue-500"
              />
            </label>

            <label className="space-y-1.5 text-xs">
              <span className="text-slate-300 font-medium block">Department</span>
              <select
                value={departmentId}
                onChange={(e) => {
                  const nextDept = e.target.value;
                  setDepartmentId(nextDept);
                  const first = classes.find((c) => c.departmentId === nextDept);
                  if (first) setClassId(first.id);
                }}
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
              <span className="text-slate-300 font-medium block">Year / Semester / Section</span>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-slate-100 text-sm focus:outline-none focus:border-blue-500"
              >
                {filteredClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    Year {c.year} · Sem {c.semester} · Sec {c.section}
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
            disabled={busy}
            className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            Sign Up &amp; Create Student Account
          </button>

          <p className="text-xs text-slate-400 text-center">
            Already have a student account?{' '}
            <button
              type="button"
              onClick={() => {
                setMode('signin');
                setError(null);
              }}
              className="text-blue-400 hover:underline font-medium"
            >
              Sign In with USN &amp; Password
            </button>
          </p>
        </form>
      )}
    </div>
  );
}
