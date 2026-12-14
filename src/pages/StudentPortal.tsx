import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Camera,
  CheckCircle2,
  Clock,
  History,
  LayoutDashboard,
  LogIn,
  LogOut,
  ShieldCheck,
  UserCheck,
  UserPlus,
  AlertCircle,
  Loader2,
  RefreshCw,
  ScanFace,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  getStudentPrivateContact,
  listAttendanceSessions,
  listClasses,
  listClassrooms,
  listDepartments,
  listFaculty,
  listStudentAttendanceRecords,
  listStudentAttendanceRecordsByStudent,
  listSubjects,
  listTimetable,
  listVerificationLogs,
  listVerificationLogsByStudent,
  updateStudentSelfProfile,
} from '../services/firestoreService';
import { BiometricEnrollmentModal } from '../components/BiometricEnrollmentModal';
import { AttendanceVerificationFlow } from '../components/AttendanceVerificationFlow';
import { LiveFaceCapturePreview } from '../components/LiveFaceCapturePreview';
import { StudentAuthCard } from '../components/StudentAuthCard';
import type {
  AttendanceRecord,
  AttendanceSession,
  ClassSection,
  Classroom,
  Department,
  FacultyMember,
  StudentRecord,
  SubjectRecord,
  TimetableSlot,
  VerificationLog,
} from '../types/attendance';

type StudentTab = 'dashboard' | 'timetable' | 'history' | 'profile';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function StudentPortal() {
  const {
    user,
    isAdmin,
    studentProfile,
    studentSessionUnlocked,
    studentAuthPending,
    studentAuthMode,
    setStudentAuthMode,
    serverTime,
    refreshProfile,
    refreshServerTime,
    activateStudentSession,
    lockStudentSession,
  } = useAuth();
  const [showStudentAuth, setShowStudentAuth] = useState(false);
  const [tab, setTab] = useState<StudentTab>('dashboard');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [classes, setClasses] = useState<ClassSection[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [faculty, setFaculty] = useState<FacultyMember[]>([]);
  const [timetable, setTimetable] = useState<TimetableSlot[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [vLogs, setVLogs] = useState<VerificationLog[]>([]);

  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [showEnrollModal, setShowEnrollModal] = useState(false);
  const [activeSessionForVerify, setActiveSessionForVerify] =
    useState<AttendanceSession | null>(null);

  const loadData = useCallback(async () => {
    if (!user || !studentProfile) return;
    setLoading(true);
    setError(null);
    try {
      const [depts, cls, rms, subs, facs, tt, ses, recs, logs, contact] = await Promise.all([
        listDepartments(),
        listClasses(),
        listClassrooms(),
        listSubjects(),
        listFaculty(),
        listTimetable(),
        listAttendanceSessions(),
        isAdmin
          ? listStudentAttendanceRecordsByStudent(studentProfile.id)
          : listStudentAttendanceRecords(user.uid),
        isAdmin
          ? listVerificationLogsByStudent(studentProfile.id)
          : listVerificationLogs(user.uid),
        getStudentPrivateContact(studentProfile.id).catch(() => null),
      ]);
      setDepartments(depts);
      setClasses(cls);
      setClassrooms(rms);
      setSubjects(subs);
      setFaculty(facs);
      setTimetable(tt);
      setSessions(ses);
      setRecords(recs);
      setVLogs(logs);
      setEditName(studentProfile.fullName);
      if (contact) {
        setEditEmail(contact.email);
        setEditPhone(contact.phone);
      } else if (user.email) {
        setEditEmail(user.email);
      }
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Unable to load student data.';
      try {
        const parsed = JSON.parse(msg) as { error?: string; path?: string };
        if (parsed.error) msg = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
      } catch {
        // keep plain string
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [user, studentProfile, isAdmin]);

  const canEnterStudentPortal = Boolean(
    studentProfile && !studentAuthPending && studentSessionUnlocked,
  );

  useEffect(() => {
    if (canEnterStudentPortal && !showStudentAuth) {
      void loadData();
    } else {
      setLoading(false);
    }
  }, [canEnterStudentPortal, showStudentAuth, loadData]);

  const classTimetable = useMemo(() => {
    if (!studentProfile) return [];
    return timetable
      .filter((t) => t.classId === studentProfile.classId)
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  }, [timetable, studentProfile]);

  const classSessions = useMemo(() => {
    if (!studentProfile) return [];
    return sessions
      .filter((s) => s.classId === studentProfile.classId)
      .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.startTime.localeCompare(a.startTime));
  }, [sessions, studentProfile]);

  const getWindowState = useCallback(
    (s: AttendanceSession): { open: boolean; label: string } => {
      if (s.status === 'CANCELLED') return { open: false, label: 'CANCELLED' };
      if (s.status === 'CLOSED') return { open: false, label: 'CLOSED' };
      if (!serverTime) return { open: false, label: 'SYNCING' };
      if (s.sessionDate !== serverTime.date) {
        return s.sessionDate > serverTime.date
          ? { open: false, label: 'NOT OPEN' }
          : { open: false, label: 'CLOSED' };
      }
      const nowMin = toMinutes(serverTime.time);
      const startMin = toMinutes(s.startTime);
      const endMin = toMinutes(s.endTime);
      if (nowMin < startMin) return { open: false, label: 'NOT OPEN' };
      if (nowMin >= endMin) return { open: false, label: 'CLOSED' };
      return { open: true, label: 'OPEN' };
    },
    [serverTime],
  );

  // Determine open sessions and the featured current/upcoming session for today
  const openTodaySessions = useMemo(() => {
    if (!serverTime) return [];
    return classSessions.filter(
      (s) =>
        s.sessionDate === serverTime.date &&
        getWindowState(s).open &&
        !records.some((r) => r.sessionId === s.id),
    );
  }, [classSessions, serverTime, getWindowState, records]);

  const featuredSession = useMemo(() => {
    if (!serverTime) return classSessions[0] || null;
    if (openTodaySessions[0]) return openTodaySessions[0];
    const todaySessions = classSessions.filter((s) => s.sessionDate === serverTime.date);
    const openNow = todaySessions.find((s) => getWindowState(s).open);
    return openNow || todaySessions[0] || classSessions[0] || null;
  }, [classSessions, serverTime, getWindowState, openTodaySessions]);

  const attendanceStats = useMemo(() => {
    const totalConducted = classSessions.filter((s) => s.status !== 'CANCELLED').length;
    const presentCount = records.filter((r) => r.status === 'PRESENT').length;
    const excusedCount = records.filter((r) => r.status === 'EXCUSED').length;
    const pct = totalConducted > 0 ? Math.round((presentCount / totalConducted) * 100) : 0;
    return {
      totalConducted,
      presentCount,
      excusedCount,
      missedCount: Math.max(0, totalConducted - presentCount - excusedCount),
      pct,
    };
  }, [classSessions, records]);

  if (!user) return null;

  if (!canEnterStudentPortal || !studentProfile || showStudentAuth) {
    return (
      <div className="py-4 space-y-4">
        {canEnterStudentPortal && showStudentAuth && (
          <div className="max-w-2xl mx-auto flex justify-end">
            <button
              type="button"
              onClick={() => setShowStudentAuth(false)}
              className="text-xs text-slate-300 hover:text-white underline"
            >
              Back to Student Dashboard
            </button>
          </div>
        )}
        <StudentAuthCard
          uid={user.uid}
          defaultEmail={user.email || ''}
          defaultName={user.displayName || ''}
          isAdmin={isAdmin}
          defaultUsn={studentProfile?.usn || ''}
          initialMode={studentAuthMode}
          onSignedIn={async (stu: StudentRecord) => {
            activateStudentSession(stu);
            setShowStudentAuth(false);
          }}
          onSignedUp={async () => {
            await refreshProfile();
          }}
        />
      </div>
    );
  }

  const firstName = studentProfile.fullName.split(' ')[0];
  const dept = departments.find((d) => d.id === studentProfile.departmentId);
  const cls = classes.find((c) => c.id === studentProfile.classId);

  const featuredRecord = featuredSession
    ? records.find((r) => r.sessionId === featuredSession.id)
    : undefined;
  const featuredSubject = featuredSession
    ? subjects.find((s) => s.id === featuredSession.subjectId)
    : undefined;
  const featuredClassroom = featuredSession
    ? classrooms.find((c) => c.id === featuredSession.classroomId)
    : undefined;
  const featuredWindow = featuredSession ? getWindowState(featuredSession) : null;

  const canMarkFeatured =
    Boolean(featuredSession) &&
    Boolean(featuredClassroom) &&
    Boolean(featuredWindow?.open) &&
    !featuredRecord &&
    studentProfile.status === 'ACTIVE' &&
    studentProfile.enrollmentStatus === 'ENROLLED';

  return (
    <div className="space-y-6 pb-24 md:pb-8">
      {/* Sub-navigation for desktop */}
      <div className="hidden md:flex items-center justify-between gap-4 border-b border-slate-800/80 pb-4">
        <div className="flex items-center gap-2">
          {[
            { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
            { id: 'timetable', label: 'Timetable', icon: CalendarClock },
            { id: 'history', label: 'History & Logs', icon: History },
            { id: 'profile', label: 'Profile & Biometrics', icon: UserCheck },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as StudentTab)}
                className={`min-h-[40px] px-4 py-2 rounded-xl text-sm font-medium flex items-center gap-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800/60 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400 font-mono tabular-nums mr-1">
            {serverTime ? `${serverTime.date} · ${serverTime.timeWithSeconds} IST` : 'Syncing server clock...'}
          </span>
          <button
            type="button"
            onClick={() => {
              setStudentAuthMode('signin');
              setShowStudentAuth(true);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setStudentAuthMode('signup');
              setShowStudentAuth(true);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Sign Up
          </button>
          <button
            type="button"
            onClick={() => lockStudentSession()}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-rose-300 hover:text-rose-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
          <button
            type="button"
            onClick={() => void Promise.all([refreshServerTime(), loadData()])}
            disabled={loading}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-800 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Mobile Clock & Refresh Strip */}
      <div className="md:hidden flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 bg-[#111C33] border border-slate-800 rounded-xl px-3.5 py-2">
        <span className="font-mono tabular-nums">
          {serverTime ? `${serverTime.date} · ${serverTime.time} IST` : 'Syncing clock...'}
        </span>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setStudentAuthMode('signin');
              setShowStudentAuth(true);
            }}
            className="text-slate-200 hover:text-white font-medium flex items-center gap-1"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setStudentAuthMode('signup');
              setShowStudentAuth(true);
            }}
            className="text-slate-200 hover:text-white font-medium flex items-center gap-1"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Sign Up
          </button>
          <button
            type="button"
            onClick={() => lockStudentSession()}
            className="text-rose-300 hover:text-rose-200 font-medium flex items-center gap-1"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
          <button
            type="button"
            onClick={() => void Promise.all([refreshServerTime(), loadData()])}
            disabled={loading}
            className="text-blue-400 font-medium flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-sm text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex items-center justify-center gap-3 text-sm text-slate-300">
          <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
          <span>Loading student dashboard...</span>
        </div>
      ) : (
        <>
          {tab === 'dashboard' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Primary Attendance Focal Card */}
              <div className="lg:col-span-7 rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <h1 className="text-2xl font-bold text-white">Hello, {firstName}!</h1>
                    <p className="text-xs text-slate-400 mt-1">
                      <span className="font-mono">{studentProfile.usn}</span>
                      {' · '}
                      {dept?.departmentCode || 'Dept'}
                      {cls ? ` · Year ${cls.year} Sem ${cls.semester} Sec ${cls.section}` : ''}
                    </p>
                  </div>
                  {studentProfile.enrollmentStatus === 'ENROLLED' ? (
                    <span className="text-xs font-medium text-emerald-400 flex items-center gap-1.5 whitespace-nowrap">
                      <ShieldCheck className="w-4 h-4" />
                      Face Enrolled
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowEnrollModal(true)}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap hover:bg-amber-500/25"
                    >
                      <ScanFace className="w-4 h-4" />
                      Enroll Face
                    </button>
                  )}
                </div>

                {studentProfile.status !== 'ACTIVE' && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
                    Your student account is currently INACTIVE. Contact your administrator.
                  </div>
                )}

                {featuredSession ? (
                  <div className="pt-4 border-t border-slate-800 space-y-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-400">
                        Today&apos;s Attendance Session
                      </span>
                      <span
                        className={`text-xs font-semibold flex items-center gap-1.5 ${
                          featuredRecord
                            ? 'text-emerald-400'
                            : featuredWindow?.open
                              ? 'text-emerald-400'
                              : featuredWindow?.label === 'NOT OPEN'
                                ? 'text-amber-400'
                                : 'text-rose-400'
                        }`}
                      >
                        {featuredRecord
                          ? 'ALREADY MARKED · PRESENT'
                          : `STATUS: ${featuredWindow?.label}`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 py-2">
                      <div>
                        <span className="text-[11px] text-slate-400 block">Current Period</span>
                        <span className="text-base font-semibold text-white mt-0.5 block">
                          {featuredSubject?.subjectName || featuredSession.subjectId}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400 block">Classroom</span>
                        <span className="text-base font-semibold text-white font-mono mt-0.5 block">
                          {featuredClassroom?.roomName || featuredSession.classroomId}
                        </span>
                      </div>
                      <div>
                        <span className="text-[11px] text-slate-400 block">Time Window (IST)</span>
                        <span className="text-base font-semibold text-white font-mono tabular-nums mt-0.5 block">
                          {featuredSession.startTime} – {featuredSession.endTime}
                        </span>
                      </div>
                    </div>

                    {studentProfile.enrollmentStatus !== 'ENROLLED' ? (
                      <button
                        type="button"
                        onClick={() => setShowEnrollModal(true)}
                        className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        <Camera className="w-4 h-4" />
                        Complete Biometric Face Enrollment First
                      </button>
                    ) : featuredRecord ? (
                      <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between text-xs">
                        <span className="text-emerald-300 font-medium flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4" />
                          Attendance recorded ({featuredRecord.status})
                        </span>
                        <span className="text-slate-400 font-mono">
                          {featuredRecord.verificationStatus}
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={!canMarkFeatured}
                        onClick={() => setActiveSessionForVerify(featuredSession)}
                        className="w-full min-h-[48px] px-5 py-3.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                      >
                        <ShieldCheck className="w-4 h-4" />
                        {canMarkFeatured
                          ? 'MARK ATTENDANCE'
                          : `ATTENDANCE ${featuredWindow?.label || 'CLOSED'}`}
                      </button>
                    )}

                    {openTodaySessions.length > 1 && (
                      <div className="pt-3 border-t border-slate-800 space-y-2">
                        <p className="text-xs font-medium text-blue-300">
                          Other Open Sessions Available Now ({openTodaySessions.length - 1})
                        </p>
                        {openTodaySessions
                          .filter((s) => s.id !== featuredSession.id)
                          .map((s) => {
                            const sub = subjects.find((x) => x.id === s.subjectId);
                            const rm = classrooms.find((x) => x.id === s.classroomId);
                            return (
                              <div
                                key={s.id}
                                className="p-3 rounded-xl bg-[#0B1325] border border-slate-800 flex items-center justify-between gap-3 text-xs"
                              >
                                <div>
                                  <p className="font-semibold text-white">
                                    {sub?.subjectName || s.subjectId}
                                  </p>
                                  <p className="text-slate-400 font-mono">
                                    Room {rm?.roomName || s.classroomId} · {s.startTime}–{s.endTime}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  disabled={studentProfile.enrollmentStatus !== 'ENROLLED'}
                                  onClick={() => setActiveSessionForVerify(s)}
                                  className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-medium"
                                >
                                  Mark
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="pt-4 border-t border-slate-800 py-8 text-center space-y-2">
                    <Clock className="w-8 h-8 text-slate-500 mx-auto" />
                    <p className="text-sm font-medium text-slate-300">
                      No active attendance session right now
                    </p>
                    <p className="text-xs text-slate-500">
                      When faculty opens a session for your class, it will appear here automatically.
                    </p>
                  </div>
                )}
              </div>

              {/* Right Column: Attendance Overview + Upcoming Classes */}
              <div className="lg:col-span-5 space-y-6">
                <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-white">Attendance Summary</h2>
                    <span className="text-2xl font-bold text-blue-400 font-mono tabular-nums">
                      {attendanceStats.pct}%
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all"
                      style={{ width: `${attendanceStats.pct}%` }}
                    />
                  </div>
                  <div className="grid grid-cols-3 gap-3 pt-1 text-xs">
                    <div>
                      <span className="text-slate-400 block">Present</span>
                      <span className="text-lg font-semibold text-emerald-400 font-mono tabular-nums">
                        {attendanceStats.presentCount}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Missed</span>
                      <span className="text-lg font-semibold text-rose-400 font-mono tabular-nums">
                        {attendanceStats.missedCount}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Sessions</span>
                      <span className="text-lg font-semibold text-white font-mono tabular-nums">
                        {attendanceStats.totalConducted}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-base font-semibold text-white">Recent Sessions</h2>
                    <button
                      type="button"
                      onClick={() => setTab('history')}
                      className="text-xs text-blue-400 hover:underline"
                    >
                      View all
                    </button>
                  </div>

                  {classSessions.length === 0 ? (
                    <p className="text-xs text-slate-400 py-4">No sessions scheduled yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-800">
                      {classSessions.slice(0, 4).map((s) => {
                        const sub = subjects.find((x) => x.id === s.subjectId);
                        const rm = classrooms.find((x) => x.id === s.classroomId);
                        const rec = records.find((r) => r.sessionId === s.id);
                        const win = getWindowState(s);
                        return (
                          <div key={s.id} className="py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-white truncate">
                                {sub?.subjectName || s.subjectId}
                              </p>
                              <p className="text-xs text-slate-400 font-mono tabular-nums">
                                {s.sessionDate} · {s.startTime}–{s.endTime} · Room {rm?.roomName || s.classroomId}
                              </p>
                            </div>
                            {rec ? (
                              <span className="text-xs font-medium text-emerald-400 whitespace-nowrap">
                                {rec.status}
                              </span>
                            ) : win.open && studentProfile.enrollmentStatus === 'ENROLLED' ? (
                              <button
                                type="button"
                                onClick={() => setActiveSessionForVerify(s)}
                                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium whitespace-nowrap"
                              >
                                Mark
                              </button>
                            ) : (
                              <span className="text-xs font-medium text-slate-400 whitespace-nowrap">
                                {win.label}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Integrated Live Face Capture Module right on Dashboard */}
              <div className="lg:col-span-12">
                <LiveFaceCapturePreview
                  studentUsn={studentProfile.usn}
                  enrollmentStatus={studentProfile.enrollmentStatus}
                  onOpenEnrollment={() => setShowEnrollModal(true)}
                />
              </div>
            </div>
          )}

          {tab === 'timetable' && (
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white">Weekly Timetable</h2>
                <span className="text-xs text-slate-400">
                  {cls ? `Year ${cls.year} · Sem ${cls.semester} · Sec ${cls.section}` : ''}
                </span>
              </div>

              {classTimetable.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">
                  No timetable slots published for your class yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-800">
                  {classTimetable.map((slot) => {
                    const sub = subjects.find((s) => s.id === slot.subjectId);
                    const rm = classrooms.find((c) => c.id === slot.classroomId);
                    const fac = faculty.find((f) => f.id === slot.facultyId);
                    const isToday = serverTime?.dayOfWeek === slot.dayOfWeek;
                    return (
                      <div
                        key={slot.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-medium text-blue-400">
                              {DAYS[slot.dayOfWeek]}
                            </span>
                            {isToday && (
                              <span className="text-[11px] font-medium text-emerald-400">
                                · Today
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-semibold text-white mt-0.5">
                            {sub?.subjectName || slot.subjectId} ({sub?.subjectCode || ''})
                          </p>
                          <p className="text-xs text-slate-400">
                            {fac?.fullName || 'Faculty'} · Room {rm?.roomName || slot.classroomId}
                          </p>
                        </div>
                        <div className="text-sm font-mono tabular-nums text-slate-200">
                          {slot.startTime} – {slot.endTime} IST
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'history' && (
            <div className="space-y-6">
              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4">
                <h2 className="text-lg font-semibold text-white">Attendance History</h2>
                {classSessions.length === 0 ? (
                  <p className="text-sm text-slate-400 py-6 text-center">
                    No attendance sessions conducted yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2.5 pr-4 font-medium">Date</th>
                          <th className="py-2.5 pr-4 font-medium">Subject</th>
                          <th className="py-2.5 pr-4 font-medium">Window (IST)</th>
                          <th className="py-2.5 pr-4 font-medium">Outcome</th>
                          <th className="py-2.5 font-medium">Verification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {classSessions.map((s) => {
                          const sub = subjects.find((x) => x.id === s.subjectId);
                          const rec = records.find((r) => r.sessionId === s.id);
                          const win = getWindowState(s);
                          const statusText = rec
                            ? rec.status
                            : win.open
                              ? 'OPEN'
                              : win.label === 'NOT OPEN'
                                ? 'SCHEDULED'
                                : 'MISSED';
                          return (
                            <tr key={s.id}>
                              <td className="py-3 pr-4 font-mono tabular-nums text-slate-300">
                                {s.sessionDate}
                              </td>
                              <td className="py-3 pr-4 font-medium text-white">
                                {sub?.subjectName || s.subjectId}
                              </td>
                              <td className="py-3 pr-4 font-mono tabular-nums text-slate-400">
                                {s.startTime}–{s.endTime}
                              </td>
                              <td
                                className={`py-3 pr-4 font-semibold ${
                                  statusText === 'PRESENT'
                                    ? 'text-emerald-400'
                                    : statusText === 'MISSED'
                                      ? 'text-rose-400'
                                      : 'text-amber-300'
                                }`}
                              >
                                {statusText}
                              </td>
                              <td className="py-3 font-mono text-slate-400">
                                {rec ? (
                                  rec.verificationStatus
                                ) : win.open && studentProfile.enrollmentStatus === 'ENROLLED' ? (
                                  <button
                                    type="button"
                                    onClick={() => setActiveSessionForVerify(s)}
                                    className="px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-sans font-medium"
                                  >
                                    Mark Now
                                  </button>
                                ) : (
                                  '—'
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4">
                <h2 className="text-lg font-semibold text-white">Verification Attempt Logs</h2>
                {vLogs.length === 0 ? (
                  <p className="text-sm text-slate-400 py-4">No verification attempts logged yet.</p>
                ) : (
                  <div className="divide-y divide-slate-800 text-xs">
                    {vLogs.map((log) => (
                      <div key={log.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <p className="text-slate-200 font-mono">
                            Beacon: {log.beaconStatus} · Liveness: {log.livenessStatus} · Face: {log.faceMatchStatus}
                          </p>
                          {log.failureReason && (
                            <p className="text-rose-300">{log.failureReason}</p>
                          )}
                        </div>
                        <span className="font-mono tabular-nums text-slate-400">
                          {typeof log.similarityScore === 'number'
                            ? `Score: ${(log.similarityScore * 100).toFixed(1)}%`
                            : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-5 space-y-6">
                <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-5">
                  <h2 className="text-lg font-semibold text-white">
                    Student Profile &amp; Biometric Settings
                  </h2>
                  <div className="divide-y divide-slate-800 text-sm">
                    <div className="py-3 flex justify-between">
                      <span className="text-slate-400">Full Name</span>
                      <span className="text-white font-medium">{studentProfile.fullName}</span>
                    </div>
                    <div className="py-3 flex justify-between">
                      <span className="text-slate-400">USN</span>
                      <span className="text-white font-mono">{studentProfile.usn}</span>
                    </div>
                    <div className="py-3 flex justify-between gap-2">
                      <span className="text-slate-400">Firebase UID</span>
                      <span className="text-slate-300 font-mono text-xs truncate max-w-[180px]">
                        {user.uid}
                      </span>
                    </div>
                    <div className="py-3 flex justify-between">
                      <span className="text-slate-400">Department</span>
                      <span className="text-white">
                        {dept?.departmentName || studentProfile.departmentId}
                      </span>
                    </div>
                    <div className="py-3 flex justify-between">
                      <span className="text-slate-400">Class &amp; Section</span>
                      <span className="text-white">
                        {cls
                          ? `Year ${cls.year} · Sem ${cls.semester} · Sec ${cls.section}`
                          : studentProfile.classId}
                      </span>
                    </div>
                    <div className="py-3 flex justify-between">
                      <span className="text-slate-400">Account Status</span>
                      <span className="text-emerald-400 font-medium">{studentProfile.status}</span>
                    </div>
                    <div className="py-3 flex justify-between">
                      <span className="text-slate-400">Biometric Enrollment</span>
                      <span
                        className={`font-medium ${
                          studentProfile.enrollmentStatus === 'ENROLLED'
                            ? 'text-emerald-400'
                            : 'text-amber-300'
                        }`}
                      >
                        {studentProfile.enrollmentStatus}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowEnrollModal(true)}
                    className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                  >
                    <ScanFace className="w-4 h-4" />
                    {studentProfile.enrollmentStatus === 'ENROLLED'
                      ? 'Re-Enroll or Delete Biometric Template'
                      : 'Enroll Biometric Face Template'}
                  </button>
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setSavingProfile(true);
                    setError(null);
                    setProfileNotice(null);
                    try {
                      await updateStudentSelfProfile(studentProfile.id, {
                        fullName: editName,
                        email: editEmail,
                        phone: editPhone,
                      });
                      await refreshProfile();
                      await loadData();
                      setProfileNotice('Profile and contact details updated.');
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Profile update failed.');
                    } finally {
                      setSavingProfile(false);
                    }
                  }}
                  className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-3 text-xs"
                >
                  <h3 className="text-base font-semibold text-white">Update Contact Details</h3>
                  {profileNotice && (
                    <p className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-200">
                      {profileNotice}
                    </p>
                  )}
                  <label className="block space-y-1">
                    <span className="text-slate-300">Full Name</span>
                    <input
                      required
                      minLength={2}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-slate-300">Email</span>
                    <input
                      required
                      type="email"
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-slate-300">Phone Number</span>
                    <input
                      required
                      minLength={7}
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="+91 9876543210"
                      className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                    />
                  </label>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="w-full min-h-[42px] rounded-xl border border-slate-700 hover:bg-slate-800 text-white font-medium"
                  >
                    {savingProfile ? 'Saving...' : 'Save Profile Changes'}
                  </button>
                </form>
              </div>

              <div className="lg:col-span-7">
                <LiveFaceCapturePreview
                  studentUsn={studentProfile.usn}
                  enrollmentStatus={studentProfile.enrollmentStatus}
                  onOpenEnrollment={() => setShowEnrollModal(true)}
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* Mobile Fixed Bottom Thumb Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#0B1325]/95 backdrop-blur-md border-t border-slate-800 grid grid-cols-4 h-16 pb-safe">
        {[
          { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
          { id: 'timetable', label: 'Timetable', icon: CalendarClock },
          { id: 'history', label: 'History', icon: History },
          { id: 'profile', label: 'Profile', icon: UserCheck },
        ].map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id as StudentTab)}
              className={`flex flex-col items-center justify-center gap-1 min-h-[44px] ${
                active ? 'text-blue-400' : 'text-slate-400'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] font-medium">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {showEnrollModal && (
        <BiometricEnrollmentModal
          student={studentProfile}
          uid={user.uid}
          onClose={() => setShowEnrollModal(false)}
          onCompleted={async () => {
            await refreshProfile();
            await loadData();
          }}
        />
      )}

      {activeSessionForVerify && (
        <AttendanceVerificationFlow
          student={studentProfile}
          uid={user.uid}
          session={activeSessionForVerify}
          subject={subjects.find((s) => s.id === activeSessionForVerify.subjectId)}
          classroom={
            classrooms.find((c) => c.id === activeSessionForVerify.classroomId) || {
              id: activeSessionForVerify.classroomId,
              roomName: activeSessionForVerify.classroomId,
              floor: 'Campus',
              beaconUuid: 'f7826da6-4fa2-4e98-8024-bc5b71e0893e',
              major: 1,
              minor: 101,
              rssiThreshold: -78,
              status: 'ACTIVE',
            }
          }
          onClose={() => setActiveSessionForVerify(null)}
          onMarked={async () => {
            await loadData();
          }}
        />
      )}
    </div>
  );
}
