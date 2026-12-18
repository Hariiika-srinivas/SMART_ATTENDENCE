import {
  AlertTriangle,
  Bluetooth,
  Clock,
  ExternalLink,
  Loader2,
  LogIn,
  LogOut,
  ScanFace,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import firebaseConfig from '../firebase-applet-config.json';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StudentPortal } from './pages/StudentPortal';
import { FacultyDashboard } from './pages/FacultyDashboard';
import { AdminDashboard } from './pages/AdminDashboard';

function AppShell() {
  const {
    user,
    authReady,
    loadingRole,
    isAdmin,
    adminBootstrapClaimed,
    activePortal,
    setActivePortal,
    signingIn,
    authError,
    clearAuthError,
    claimInitialAdmin,
    loginWithGoogle,
    logout,
  } = useAuth();

  return (
    <div className="min-h-screen bg-[#070D1A] text-slate-100 flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-[#070D1A]/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-8">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            VeriCampus
          </a>

          {user ? (
            <nav className="flex items-center gap-5 text-sm font-medium">
              <button
                type="button"
                onClick={() => setActivePortal('student')}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activePortal === 'student'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Student
              </button>
              <button
                type="button"
                onClick={() => setActivePortal('faculty')}
                className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                  activePortal === 'faculty'
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                Faculty
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setActivePortal('admin')}
                  className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
                    activePortal === 'admin'
                      ? 'border-blue-500 text-white'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Admin
                </button>
              )}
            </nav>
          ) : (
            <div className="hidden sm:flex items-center gap-6 text-xs text-slate-400">
              <span className="whitespace-nowrap">BLE Proximity</span>
              <span className="whitespace-nowrap">Active Liveness</span>
              <span className="whitespace-nowrap">1:1 Face Match</span>
            </div>
          )}

          <div className="shrink-0">
            {user ? (
              <button
                type="button"
                onClick={() => void logout()}
                className="min-h-[40px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium flex items-center gap-2 whitespace-nowrap transition-colors"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            ) : (
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void loginWithGoogle()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium flex items-center gap-2 whitespace-nowrap transition-colors"
              >
                {signingIn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogIn className="w-3.5 h-3.5" />
                )}
                {signingIn ? 'Signing In...' : 'Sign In'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {authError && (
          <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs sm:text-sm text-rose-200 flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-2">
                <p>{authError}</p>
                {authError.includes('Authorized domains') && typeof window !== 'undefined' && (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <span className="px-2 py-1 rounded-lg bg-[#0B1325] border border-slate-700 font-mono text-[11px] text-slate-200">
                      {window.location.hostname}
                    </span>
                    <a
                      href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/authentication/settings`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors"
                    >
                      Open Firebase Authorized Domains
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={clearAuthError}
              aria-label="Dismiss authentication message"
              className="text-rose-300 hover:text-white shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
        {!authReady || loadingRole ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-sm text-slate-300">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            <span>Initializing secure session...</span>
          </div>
        ) : !user ? (
          <div className="py-8 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-7 space-y-6">
              <p className="text-xs font-medium text-blue-400">
                College Smart Attendance Platform · Asia/Kolkata Server Time
              </p>
              <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white leading-[1.12]">
                Classroom attendance verified by proximity, liveness, and 1:1 biometrics.
              </h1>
              <p className="text-base text-slate-300 max-w-2xl leading-relaxed">
                Students mark attendance only inside faculty-configured time windows after verifying their assigned classroom Bluetooth beacon, randomized MediaPipe facial liveness challenges, and AES-256-GCM encrypted 1:1 face template.
              </p>
              <div className="pt-2 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {/* Individual Student Portal Entry */}
                  <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-4 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-white">Student Portal</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Sign up with your USN or sign in to mark attendance.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => void loginWithGoogle('student', 'signin')}
                        className="min-h-[42px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        Sign In
                      </button>
                      <button
                        type="button"
                        onClick={() => void loginWithGoogle('student', 'signup')}
                        className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Sign Up
                      </button>
                    </div>
                  </div>

                  {/* Individual Faculty Portal Entry */}
                  <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-4 space-y-3">
                    <div>
                      <p className="text-sm font-semibold text-white">Faculty Portal</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Sign up with a Faculty ID or sign in to audit classes.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => void loginWithGoogle('faculty', 'signin')}
                        className="min-h-[42px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <LogIn className="w-3.5 h-3.5" />
                        Sign In
                      </button>
                      <button
                        type="button"
                        onClick={() => void loginWithGoogle('faculty', 'signup')}
                        className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Sign Up
                      </button>
                    </div>
                  </div>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => void loginWithGoogle('admin')}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#0B1325] border border-slate-800 hover:border-slate-700 text-slate-300 hover:text-white text-xs font-medium inline-flex items-center gap-2 transition-colors"
                  >
                    <ShieldCheck className="w-4 h-4 text-blue-400" />
                    Administrator Sign In (Full Campus Access)
                  </button>
                </div>
              </div>
            </div>

            <div className="lg:col-span-5 rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-5">
              <h2 className="text-base font-semibold text-white">
                Enforced Verification Pipeline
              </h2>
              <div className="divide-y divide-slate-800 text-sm">
                <div className="py-3.5 flex items-start gap-3">
                  <Clock className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-white">Server Time Window Enforcement</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Asia/Kolkata backend clock validates open periods and blocks late or early attempts.
                    </p>
                  </div>
                </div>
                <div className="py-3.5 flex items-start gap-3">
                  <Bluetooth className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-white">Classroom BLE Beacon Check</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Capacitor Android BLE scanner verifies UUID, Major, Minor, and filtered RSSI threshold.
                    </p>
                  </div>
                </div>
                <div className="py-3.5 flex items-start gap-3">
                  <ScanFace className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-white">Active Liveness & PAD Heuristics</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Randomized blink, head rotation, multi-face rejection, and 3D depth parallax validation.
                    </p>
                  </div>
                </div>
                <div className="py-3.5 flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium text-white">Encrypted 1:1 Cosine Matching</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Templates encrypted at rest via AES-256-GCM; matched strictly 1:1 against student USN.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ) : activePortal === 'admin' && isAdmin ? (
          <AdminDashboard />
        ) : activePortal === 'faculty' ? (
          <FacultyDashboard />
        ) : (
          <div className="space-y-6">
            {!isAdmin && !adminBootstrapClaimed && user.emailVerified && (
              <div className="rounded-2xl bg-[#111C33] border border-blue-500/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-white">
                    Initial System Setup — Administrator Provisioning Available
                  </p>
                  <p className="text-xs text-slate-300">
                    No initial administrator has claimed system ownership yet. If you are the designated campus administrator (<span className="font-mono">{user.email}</span>), you can claim the one-time initial administrator role. Once claimed, this setup option locks permanently.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void claimInitialAdmin()}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  Claim Initial Admin Role
                </button>
              </div>
            )}
            <StudentPortal />
          </div>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </ErrorBoundary>
  );
}
