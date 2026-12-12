import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Loader2,
  LogIn,
  LogOut,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { FacultyAuthCard } from '../components/FacultyAuthCard';
import {
  createAttendanceSession,
  deleteAttendanceSession,
  listAttendanceSessions,
  listAuditLogs,
  listClasses,
  listClassrooms,
  listSessionAttendanceRecords,
  listStudents,
  listSubjects,
  listTimetable,
  listVerificationLogs,
  manualCorrectAttendance,
  updateAttendanceSessionStatus,
} from '../services/firestoreService';
import type {
  AttendanceRecord,
  AttendanceSession,
  AuditLog,
  ClassSection,
  Classroom,
  FacultyMember,
  StudentRecord,
  SubjectRecord,
  TimetableSlot,
  VerificationLog,
} from '../types/attendance';

type FacultyTab = 'sessions' | 'audit';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function addMinutes(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + mins);
  const nh = String(Math.floor(total / 60)).padStart(2, '0');
  const nm = String(total % 60).padStart(2, '0');
  return `${nh}:${nm}`;
}

function formatError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string };
    if (parsed.error) return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
  } catch {
    // plain text
  }
  return raw || fallback;
}

export function FacultyDashboard() {
  const {
    user,
    facultyId,
    facultyProfile,
    studentProfile,
    isAdmin,
    facultySessionUnlocked,
    facultyAuthPending,
    facultyAuthMode,
    setFacultyAuthMode,
    serverTime,
    refreshProfile,
    refreshServerTime,
    activateFacultySession,
    lockFacultySession,
  } = useAuth();

  const [showFacultyAuth, setShowFacultyAuth] = useState(false);
  const [tab, setTab] = useState<FacultyTab>('sessions');

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [classes, setClasses] = useState<ClassSection[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [allSubjects, setAllSubjects] = useState<SubjectRecord[]>([]);
  const [timetable, setTimetable] = useState<TimetableSlot[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [sessionRecords, setSessionRecords] = useState<AttendanceRecord[]>([]);
  const [verificationLogs, setVerificationLogs] = useState<VerificationLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Create session form
  const [newSubjectId, setNewSubjectId] = useState('');
  const [newClassroomId, setNewClassroomId] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [creating, setCreating] = useState(false);

  // Manual correction modal
  const [overrideTarget, setOverrideTarget] = useState<StudentRecord | null>(null);
  const [overrideStatus, setOverrideStatus] = useState<'PRESENT' | 'ABSENT' | 'EXCUSED'>('PRESENT');
  const [overrideReason, setOverrideReason] = useState('');
  const [savingOverride, setSavingOverride] = useState(false);

  const canEnterConsole = Boolean(
    !facultyAuthPending && facultyProfile && facultySessionUnlocked,
  );

  const loadAll = useCallback(async () => {
    if (!canEnterConsole) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [cls, rms, subs, tt, ses, stus, logs, audits] = await Promise.all([
        listClasses(),
        listClassrooms(),
        listSubjects(),
        listTimetable(),
        listAttendanceSessions(),
        listStudents(),
        listVerificationLogs(),
        listAuditLogs().catch(() => []),
      ]);
      setClasses(cls);
      setClassrooms(rms);
      setAllSubjects(subs);
      const activeFacId = facultyProfile?.id || facultyId;
      const visibleSubs = activeFacId
        ? subs.filter((s) => s.facultyId === activeFacId)
        : subs;
      const effectiveSubs = visibleSubs.length ? visibleSubs : subs;
      setSubjects(effectiveSubs);
      setTimetable(tt);
      const sortedSes = ses.sort(
        (a, b) =>
          b.sessionDate.localeCompare(a.sessionDate) || b.startTime.localeCompare(a.startTime),
      );
      setSessions(sortedSes);
      setStudents(stus);
      setVerificationLogs(logs);
      setAuditLogs(audits);

      setNewSubjectId((prev) =>
        prev && effectiveSubs.some((s) => s.id === prev) ? prev : effectiveSubs[0]?.id || '',
      );
      setNewClassroomId((prev) =>
        prev && rms.some((r) => r.id === prev) ? prev : rms[0]?.id || '',
      );
      setSelectedSessionId((prev) =>
        prev && sortedSes.some((s) => s.id === prev) ? prev : sortedSes[0]?.id || '',
      );
    } catch (err) {
      setError(formatError(err, 'Unable to load faculty dashboard.'));
    } finally {
      setLoading(false);
    }
  }, [canEnterConsole, facultyProfile?.id, facultyId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (serverTime && !newDate) {
      setNewDate(serverTime.date);
      setNewStart(serverTime.time);
      setNewEnd(addMinutes(serverTime.time, 10));
    }
  }, [serverTime, newDate]);

  const loadSessionRoster = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setSessionRecords([]);
      return;
    }
    try {
      const recs = await listSessionAttendanceRecords(sessionId);
      setSessionRecords(recs);
    } catch (err) {
      setError(formatError(err, 'Unable to fetch session attendance.'));
    }
  }, []);

  useEffect(() => {
    void loadSessionRoster(selectedSessionId);
  }, [selectedSessionId, loadSessionRoster]);

  const selectedSession = sessions.find((s) => s.id === selectedSessionId) || null;

  const classRoster = useMemo(() => {
    if (!selectedSession) return [];
    return students
      .filter((st) => st.classId === selectedSession.classId)
      .sort((a, b) => a.usn.localeCompare(b.usn));
  }, [students, selectedSession]);

  const sessionFailedLogs = useMemo(() => {
    if (!selectedSession) return [];
    return verificationLogs.filter(
      (l) =>
        l.sessionId === selectedSession.id &&
        (l.beaconStatus === 'FAILED' ||
          l.livenessStatus === 'FAILED' ||
          l.faceMatchStatus === 'FAILED'),
    );
  }, [verificationLogs, selectedSession]);

  const stats = useMemo(() => {
    const total = classRoster.length;
    const present = sessionRecords.filter((r) => r.status === 'PRESENT').length;
    const excused = sessionRecords.filter((r) => r.status === 'EXCUSED').length;
    const absent = Math.max(0, total - present - excused);
    const pct = total > 0 ? Math.round((present / total) * 100) : 0;
    return {
      total,
      present,
      excused,
      absent,
      pct,
      failedAttempts: sessionFailedLogs.length,
    };
  }, [classRoster, sessionRecords, sessionFailedLogs]);

  const facultyTimetable = useMemo(() => {
    const activeFacId = facultyProfile?.id || facultyId;
    const list = activeFacId
      ? timetable.filter((t) => t.facultyId === activeFacId)
      : timetable;
    const effective = list.length ? list : timetable;
    return effective
      .slice()
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  }, [timetable, facultyProfile?.id, facultyId]);

  if (!user) return null;

  if (!canEnterConsole || showFacultyAuth) {
    return (
      <div className="py-4 space-y-4">
        {canEnterConsole && showFacultyAuth && (
          <div className="max-w-xl mx-auto flex justify-end">
            <button
              type="button"
              onClick={() => setShowFacultyAuth(false)}
              className="text-xs text-slate-300 hover:text-white underline"
            >
              Back to Faculty Console
            </button>
          </div>
        )}
        <FacultyAuthCard
          uid={user.uid}
          defaultEmail={user.email || ''}
          defaultName={user.displayName || ''}
          isAdmin={isAdmin}
          hasStudentProfile={Boolean(studentProfile)}
          defaultFacultyCode={facultyProfile?.facultyCode || ''}
          initialMode={facultyAuthMode}
          onSignedIn={async (fac: FacultyMember) => {
            activateFacultySession(fac);
            setShowFacultyAuth(false);
            setMessage(`Signed in as ${fac.fullName}${fac.facultyCode ? ` (${fac.facultyCode})` : ''}.`);
          }}
          onSignedUp={async () => {
            await refreshProfile();
          }}
        />
      </div>
    );
  }

  const handleCreateSession = async (e: React.FormEvent, quickTenMin = false) => {
    e.preventDefault();
    const subject = subjects.find((s) => s.id === newSubjectId);
    if (!subject || !newClassroomId) {
      setError('Select a subject and classroom before opening a session.');
      return;
    }
    const dateVal = quickTenMin && serverTime ? serverTime.date : newDate;
    const startVal = quickTenMin && serverTime ? serverTime.time : newStart;
    const endVal = quickTenMin && serverTime ? addMinutes(serverTime.time, 10) : newEnd;

    if (!dateVal || !startVal || !endVal || endVal <= startVal) {
      setError('End time must be after start time.');
      return;
    }

    setCreating(true);
    setError(null);
    setMessage(null);
    try {
      const id = await createAttendanceSession({
        subjectId: subject.id,
        classroomId: newClassroomId,
        facultyId: facultyProfile?.id || facultyId || subject.facultyId,
        classId: subject.classId,
        sessionDate: dateVal,
        startTime: startVal,
        endTime: endVal,
        status: 'OPEN',
      });
      await loadAll();
      setSelectedSessionId(id);
      setMessage(`Session opened for ${subject.subjectName} (${startVal}–${endVal} IST).`);
    } catch (err) {
      setError(formatError(err, 'Failed to create session.'));
    } finally {
      setCreating(false);
    }
  };

  const handleLaunchFromTimetable = async (slot: TimetableSlot) => {
    if (!serverTime) {
      setError('Server clock is still syncing. Try again in a moment.');
      return;
    }
    setCreating(true);
    setError(null);
    setMessage(null);
    try {
      const endVal = addMinutes(serverTime.time, 10);
      const id = await createAttendanceSession({
        timetableId: slot.id,
        subjectId: slot.subjectId,
        classroomId: slot.classroomId,
        facultyId: facultyProfile?.id || facultyId || slot.facultyId,
        classId: slot.classId,
        sessionDate: serverTime.date,
        startTime: serverTime.time,
        endTime: endVal,
        status: 'OPEN',
      });
      await loadAll();
      setSelectedSessionId(id);
      setTab('sessions');
      const sub = allSubjects.find((s) => s.id === slot.subjectId);
      setMessage(
        `Opened 10-minute session from timetable for ${sub?.subjectName || slot.subjectId}.`,
      );
    } catch (err) {
      setError(formatError(err, 'Could not open session from timetable.'));
    } finally {
      setCreating(false);
    }
  };

  const handleSessionStatus = async (status: 'OPEN' | 'CLOSED' | 'CANCELLED') => {
    if (!selectedSession) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      await updateAttendanceSessionStatus(selectedSession.id, status);
      await loadAll();
      setMessage(`Session status updated to ${status}.`);
    } catch (err) {
      setError(formatError(err, 'Could not update session status.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!selectedSession || !isAdmin) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      await deleteAttendanceSession(selectedSession.id);
      setSelectedSessionId('');
      await loadAll();
      setMessage('Attendance session deleted.');
    } catch (err) {
      setError(formatError(err, 'Could not delete session.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleQuickMarkStudent = async (
    stu: StudentRecord,
    nextStatus: 'PRESENT' | 'ABSENT' | 'EXCUSED',
  ) => {
    if (!selectedSession) return;
    setBusyAction(true);
    setError(null);
    try {
      await manualCorrectAttendance({
        studentId: stu.id,
        studentUid: stu.uid || '',
        sessionId: selectedSession.id,
        classId: selectedSession.classId,
        subjectId: selectedSession.subjectId,
        status: nextStatus,
        reason: `Faculty roll call entry (${facultyProfile?.facultyCode || facultyProfile?.fullName || 'Faculty'})`,
      });
      await loadSessionRoster(selectedSession.id);
      setMessage(`Marked ${stu.fullName} (${stu.usn}) as ${nextStatus}.`);
    } catch (err) {
      setError(formatError(err, 'Could not note attendance.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleManualSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overrideTarget || !selectedSession || !overrideReason.trim()) return;
    setSavingOverride(true);
    setError(null);
    setMessage(null);
    try {
      await manualCorrectAttendance({
        studentId: overrideTarget.id,
        studentUid: overrideTarget.uid || '',
        sessionId: selectedSession.id,
        classId: selectedSession.classId,
        subjectId: selectedSession.subjectId,
        status: overrideStatus,
        reason: overrideReason,
      });
      const targetName = overrideTarget.fullName;
      setOverrideTarget(null);
      setOverrideReason('');
      await loadSessionRoster(selectedSession.id);
      setMessage(`Updated attendance for ${targetName} to ${overrideStatus}.`);
    } catch (err) {
      setError(formatError(err, 'Manual correction failed.'));
    } finally {
      setSavingOverride(false);
    }
  };

  const handleExportCsv = () => {
    if (!selectedSession) return;
    const sub = allSubjects.find((s) => s.id === selectedSession.subjectId);
    const rm = classrooms.find((c) => c.id === selectedSession.classroomId);
    const rows = [
      [
        'USN',
        'Full Name',
        'Subject',
        'Room',
        'Date',
        'Window',
        'Status',
        'Verification',
        'Correction Reason',
      ],
      ...classRoster.map((stu) => {
        const rec = sessionRecords.find((r) => r.studentId === stu.id);
        return [
          stu.usn,
          stu.fullName,
          sub?.subjectName || selectedSession.subjectId,
          rm?.roomName || selectedSession.classroomId,
          selectedSession.sessionDate,
          `${selectedSession.startTime}-${selectedSession.endTime}`,
          rec?.status || 'ABSENT',
          rec?.verificationStatus || 'NONE',
          rec?.correctionReason || '',
        ];
      }),
    ];
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance_${sub?.subjectCode || 'session'}_${selectedSession.sessionDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-3 text-sm text-slate-300">
        <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        <span>Loading faculty console...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {facultyProfile ? facultyProfile.fullName : 'Faculty Console'}
            {facultyProfile?.facultyCode && (
              <span className="ml-2 text-sm font-mono text-blue-400">
                ({facultyProfile.facultyCode})
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Session control, direct roll-call attendance, class &amp; period audits, and CSV exports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-[#111C33] border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setTab('sessions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'sessions' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Sessions &amp; Roll Call
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'audit' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Audit Classes &amp; Periods
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setFacultyAuthMode('signin');
              setShowFacultyAuth(true);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In
          </button>

          <button
            type="button"
            onClick={() => {
              setFacultyAuthMode('signup');
              setShowFacultyAuth(true);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Sign Up
          </button>

          <button
            type="button"
            onClick={() => lockFacultySession()}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-rose-300 hover:text-rose-200 text-xs font-medium flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>

          <button
            type="button"
            onClick={() => void Promise.all([refreshServerTime(), loadAll()])}
            disabled={loading || busyAction}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-800 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          Assigned Subjects: <strong className="text-slate-200">{subjects.length}</strong> · Scheduled Periods:{' '}
          <strong className="text-slate-200">{facultyTimetable.length}</strong>
        </span>
        <span className="font-mono tabular-nums">
          Server Clock:{' '}
          {serverTime ? `${serverTime.date} · ${serverTime.timeWithSeconds} IST` : 'Syncing...'}
        </span>
      </div>

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="text-emerald-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(subjects.length === 0 || classrooms.length === 0) && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          {subjects.length === 0 && classrooms.length === 0
            ? 'No subjects or classrooms exist yet. Open Admin → Overview → Initialize Campus Catalog (or add them in Admin) to enable session creation.'
            : subjects.length === 0
              ? 'No subjects configured yet. Create a subject in Admin → Subjects & Timetable first.'
              : 'No classrooms configured yet. Register a classroom in Admin → Rooms & Beacons first.'}
        </div>
      )}

      {tab === 'sessions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Create Session Panel */}
          <form
            onSubmit={(e) => void handleCreateSession(e, false)}
            className="lg:col-span-4 rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4"
          >
            <h2 className="text-base font-semibold text-white">Create Attendance Session</h2>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Subject &amp; Class</span>
              <select
                value={newSubjectId}
                onChange={(e) => setNewSubjectId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white"
              >
                {subjects.map((sub) => {
                  const cls = classes.find((c) => c.id === sub.classId);
                  return (
                    <option key={sub.id} value={sub.id}>
                      {sub.subjectName} ({sub.subjectCode}){' '}
                      {cls ? `· Sem ${cls.semester} ${cls.section}` : ''}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Classroom (BLE Beacon)</span>
              <select
                value={newClassroomId}
                onChange={(e) => setNewClassroomId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white"
              >
                {classrooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    {rm.roomName} · {rm.floor} (Maj {rm.major} / Min {rm.minor})
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Session Date (IST)</span>
              <input
                type="date"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300 font-medium">Start Time</span>
                <input
                  type="time"
                  required
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300 font-medium">End Time</span>
                <input
                  type="time"
                  required
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={creating || subjects.length === 0 || classrooms.length === 0}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-sm font-medium flex items-center justify-center gap-2"
            >
              <Plus className="w-4 h-4" />
              Open Custom Window
            </button>

            <button
              type="button"
              disabled={creating || !serverTime || subjects.length === 0 || classrooms.length === 0}
              onClick={(e) => void handleCreateSession(e, true)}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 text-sm font-medium flex items-center justify-center gap-2"
            >
              <Play className="w-4 h-4" />
              Open 10-Min Window Right Now
            </button>

            {facultyTimetable.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <p className="text-xs font-medium text-slate-400">
                  Assigned Timetable (Quick Launch)
                </p>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {facultyTimetable.slice(0, 8).map((tt) => {
                    const sub = allSubjects.find((s) => s.id === tt.subjectId);
                    const rm = classrooms.find((c) => c.id === tt.classroomId);
                    return (
                      <div
                        key={tt.id}
                        className="text-xs text-slate-300 flex items-center justify-between gap-2 py-1.5 border-b border-slate-800/60"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">
                            {DAYS[tt.dayOfWeek].slice(0, 3)} · {sub?.subjectName || tt.subjectId}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400">
                            Room {rm?.roomName || tt.classroomId} · {tt.startTime}–{tt.endTime}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={creating || !serverTime}
                          onClick={() => void handleLaunchFromTimetable(tt)}
                          className="shrink-0 min-h-[32px] px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:bg-blue-600/35 text-[11px] font-medium"
                        >
                          Open 10m
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </form>

          {/* Live Session Monitor */}
          <div className="lg:col-span-8 space-y-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <select
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white flex-1"
                >
                  {sessions.length === 0 && <option value="">No sessions created yet</option>}
                  {sessions.map((s) => {
                    const sub = allSubjects.find((x) => x.id === s.subjectId);
                    const rm = classrooms.find((x) => x.id === s.classroomId);
                    return (
                      <option key={s.id} value={s.id}>
                        {s.sessionDate} · {s.startTime}–{s.endTime} · {sub?.subjectName || s.subjectId} · Room{' '}
                        {rm?.roomName || s.classroomId} ({s.status})
                      </option>
                    );
                  })}
                </select>

                {selectedSession && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {selectedSession.status === 'OPEN' ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSessionStatus('CLOSED')}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <Square className="w-3.5 h-3.5" />
                        Close Window
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSessionStatus('OPEN')}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Reopen
                      </button>
                    )}
                    {selectedSession.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSessionStatus('CANCELLED')}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      CSV
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleDeleteSession()}
                        title="Delete session"
                        className="min-h-[40px] px-2.5 py-1.5 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {selectedSession && (
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-slate-800 text-xs">
                  <div>
                    <span className="text-slate-400 block">Total Students</span>
                    <span className="text-xl font-bold text-white font-mono tabular-nums">
                      {stats.total}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Present</span>
                    <span className="text-xl font-bold text-emerald-400 font-mono tabular-nums">
                      {stats.present}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Absent</span>
                    <span className="text-xl font-bold text-rose-400 font-mono tabular-nums">
                      {stats.absent}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Attendance %</span>
                    <span className="text-xl font-bold text-blue-400 font-mono tabular-nums">
                      {stats.pct}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Failed Attempts</span>
                    <span className="text-xl font-bold text-amber-300 font-mono tabular-nums">
                      {stats.failedAttempts}
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Student Roster with Quick Roll Call & Audit Override */}
            {selectedSession && (
              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-white flex items-center gap-2">
                      <Users className="w-4 h-4 text-blue-400" />
                      Class Attendance Roster &amp; Roll Call
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Use quick roll-call buttons (P / A / E) to note attendance directly or click Audit Note for custom reason.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadSessionRoster(selectedSession.id)}
                    className="text-xs text-blue-400 hover:underline"
                  >
                    Refresh Roster
                  </button>
                </div>

                {classRoster.length === 0 ? (
                  <p className="text-sm text-slate-400 py-6 text-center">
                    No students enrolled in this class section yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2.5 pr-3 font-medium">USN</th>
                          <th className="py-2.5 pr-3 font-medium">Student</th>
                          <th className="py-2.5 pr-3 font-medium">Biometrics</th>
                          <th className="py-2.5 pr-3 font-medium">Status</th>
                          <th className="py-2.5 pr-3 font-medium">Method</th>
                          <th className="py-2.5 font-medium text-right">Note Attendance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {classRoster.map((stu) => {
                          const rec = sessionRecords.find((r) => r.studentId === stu.id);
                          const status = rec?.status || 'ABSENT';
                          return (
                            <tr key={stu.id}>
                              <td className="py-3 pr-3 font-mono text-slate-300">{stu.usn}</td>
                              <td className="py-3 pr-3 font-medium text-white">{stu.fullName}</td>
                              <td
                                className={`py-3 pr-3 font-mono text-[11px] ${
                                  stu.enrollmentStatus === 'ENROLLED'
                                    ? 'text-emerald-400'
                                    : stu.enrollmentStatus === 'REVOKED'
                                      ? 'text-rose-400'
                                      : 'text-amber-300'
                                }`}
                              >
                                {stu.enrollmentStatus}
                              </td>
                              <td
                                className={`py-3 pr-3 font-semibold ${
                                  status === 'PRESENT'
                                    ? 'text-emerald-400'
                                    : status === 'EXCUSED'
                                      ? 'text-amber-300'
                                      : 'text-rose-400'
                                }`}
                              >
                                {status}
                              </td>
                              <td className="py-3 pr-3 text-slate-400">
                                {rec?.verificationStatus || 'Not Marked'}
                                {rec?.correctionReason ? ` (${rec.correctionReason})` : ''}
                              </td>
                              <td className="py-3 text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleQuickMarkStudent(stu, 'PRESENT')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                    status === 'PRESENT'
                                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                      : 'border-slate-700 text-slate-300 hover:bg-emerald-500/10'
                                  }`}
                                  title="Mark Present"
                                >
                                  P
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleQuickMarkStudent(stu, 'ABSENT')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                    status === 'ABSENT' && rec
                                      ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                                      : 'border-slate-700 text-slate-300 hover:bg-rose-500/10'
                                  }`}
                                  title="Mark Absent"
                                >
                                  A
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleQuickMarkStudent(stu, 'EXCUSED')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                    status === 'EXCUSED'
                                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                                      : 'border-slate-700 text-slate-300 hover:bg-amber-500/10'
                                  }`}
                                  title="Mark Excused"
                                >
                                  E
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOverrideTarget(stu);
                                    setOverrideStatus(status === 'PRESENT' ? 'ABSENT' : 'PRESENT');
                                    setOverrideReason('');
                                  }}
                                  className="px-2.5 py-1 rounded-md border border-slate-700 hover:bg-slate-800 text-slate-200 inline-flex items-center gap-1"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Note
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Failed Verification Attempts */}
            {selectedSession && sessionFailedLogs.length > 0 && (
              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                  Failed Verification Attempts
                </h3>
                <div className="divide-y divide-slate-800 text-xs">
                  {sessionFailedLogs.map((log) => {
                    const stu = students.find((s) => s.id === log.studentId);
                    return (
                      <div key={log.id} className="py-3 space-y-1">
                        <div className="flex justify-between">
                          <span className="font-medium text-white">
                            {stu?.fullName || log.studentId} ({stu?.usn || '—'})
                          </span>
                          <span className="font-mono text-slate-400">
                            BLE: {log.beaconStatus} · Liveness: {log.livenessStatus} · Face:{' '}
                            {log.faceMatchStatus}
                          </span>
                        </div>
                        {log.failureReason && (
                          <p className="text-rose-300">{log.failureReason}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-6">
          {/* Assigned Subjects & Class Cohorts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-blue-400" />
                  Assigned Classes &amp; Subjects
                </h2>
                <span className="text-xs font-mono text-slate-400">{subjects.length} subjects</span>
              </div>
              {subjects.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No subjects assigned yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {subjects.map((sub) => {
                    const cls = classes.find((c) => c.id === sub.classId);
                    const cohortStudents = students.filter((s) => s.classId === sub.classId);
                    const enrolledCount = cohortStudents.filter(
                      (s) => s.enrollmentStatus === 'ENROLLED',
                    ).length;
                    const conductedCount = sessions.filter((s) => s.subjectId === sub.id).length;
                    return (
                      <div key={sub.id} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-white">
                            {sub.subjectName}{' '}
                            <span className="font-mono text-blue-300">({sub.subjectCode})</span>
                          </p>
                          <p className="text-slate-400 mt-0.5">
                            {cls
                              ? `Year ${cls.year} · Sem ${cls.semester} · Sec ${cls.section}`
                              : sub.classId}{' '}
                            · {cohortStudents.length} students ({enrolledCount} face enrolled)
                          </p>
                        </div>
                        <span className="font-mono text-slate-300 shrink-0">
                          {conductedCount} sessions
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Timetable Periods Audit */}
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-blue-400" />
                  Scheduled Periods Audit
                </h2>
                <span className="text-xs font-mono text-slate-400">
                  {facultyTimetable.length} periods
                </span>
              </div>
              {facultyTimetable.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  No timetable periods scheduled yet. Admin can schedule periods under Subjects &amp; Timetable.
                </p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {facultyTimetable.map((slot) => {
                    const sub = allSubjects.find((s) => s.id === slot.subjectId);
                    const rm = classrooms.find((c) => c.id === slot.classroomId);
                    const cls = classes.find((c) => c.id === slot.classId);
                    return (
                      <div
                        key={slot.id}
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-semibold text-white">
                            {DAYS[slot.dayOfWeek]} · {sub?.subjectName || slot.subjectId}{' '}
                            <span className="font-mono text-blue-300">
                              ({sub?.subjectCode || ''})
                            </span>
                          </p>
                          <p className="text-slate-400 font-mono text-[11px] mt-0.5">
                            {slot.startTime}–{slot.endTime} IST · Room {rm?.roomName || slot.classroomId}{' '}
                            {cls ? `· Sem ${cls.semester} ${cls.section}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={creating || !serverTime}
                          onClick={() => void handleLaunchFromTimetable(slot)}
                          className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:bg-blue-600/35 text-[11px] font-medium"
                        >
                          Open 10m &amp; Take Attendance
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Session History & Roll Call Audit Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">Session Audit History</h3>
              {sessions.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No sessions conducted yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs max-h-80 overflow-y-auto">
                  {sessions.map((ses) => {
                    const sub = allSubjects.find((s) => s.id === ses.subjectId);
                    const rm = classrooms.find((r) => r.id === ses.classroomId);
                    return (
                      <div key={ses.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-white">
                            {sub?.subjectName || ses.subjectId} · Room {rm?.roomName || ses.classroomId}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400">
                            {ses.sessionDate} · {ses.startTime}–{ses.endTime} IST ({ses.status})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSessionId(ses.id);
                            setTab('sessions');
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200"
                        >
                          Inspect / Roll Call
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">Manual Attendance Audit Trail</h3>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No attendance audit entries yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs max-h-80 overflow-y-auto">
                  {auditLogs.slice(0, 30).map((aud) => (
                    <div key={aud.id} className="py-2.5 space-y-0.5">
                      <div className="flex justify-between gap-2">
                        <span className="font-mono text-blue-300 font-medium">{aud.action}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {aud.actorEmail || aud.actorUid}
                        </span>
                      </div>
                      <p className="text-slate-300">{aud.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Manual Correction / Roll Call Note Modal */}
      {overrideTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleManualSave}
            className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-white">
              Record / Correct Student Attendance
            </h3>
            <p className="text-xs text-slate-400">
              {overrideTarget.fullName} · <span className="font-mono">{overrideTarget.usn}</span>
            </p>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Attendance Status</span>
              <select
                value={overrideStatus}
                onChange={(e) =>
                  setOverrideStatus(e.target.value as 'PRESENT' | 'ABSENT' | 'EXCUSED')
                }
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white"
              >
                <option value="PRESENT">PRESENT</option>
                <option value="ABSENT">ABSENT</option>
                <option value="EXCUSED">EXCUSED</option>
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Mandatory Audit Note / Reason</span>
              <textarea
                required
                minLength={4}
                maxLength={280}
                rows={3}
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
                placeholder="e.g., Present in class; verified in person by faculty."
                className="w-full p-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white"
              />
            </label>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => setOverrideTarget(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-700 text-slate-300 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingOverride}
                className="flex-1 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                Save Attendance
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
