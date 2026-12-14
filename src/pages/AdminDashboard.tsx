import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Building2,
  Camera,
  Database,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import firebaseConfig from '../../firebase-applet-config.json';
import { useAuth } from '../context/AuthContext';
import { authFetch } from '../lib/firebase';
import { BiometricEnrollmentModal } from '../components/BiometricEnrollmentModal';
import {
  createClassSection,
  createClassroom,
  createDepartment,
  createFacultyMember,
  createSubject,
  createTimetableSlot,
  deleteAttendanceSession,
  deleteClassSection,
  deleteClassroom,
  deleteDepartment,
  deleteFacultyMember,
  deleteStudentFaceEmbedding,
  deleteStudentRecord,
  deleteSubject,
  deleteTimetableSlot,
  getSecurityConfig,
  grantAdminRole,
  initializeCampusCatalog,
  linkFacultyUid,
  listAdmins,
  listAllAttendanceRecords,
  listAttendanceSessions,
  listAuditLogs,
  listClasses,
  listClassrooms,
  listDepartments,
  listFaceEmbeddingsMetadata,
  listFaculty,
  listStudents,
  listSubjects,
  listTimetable,
  listVerificationLogs,
  logAuditAction,
  registerStudentRecord,
  removeAdminRole,
  saveSecurityConfig,
  setStudentPassword,
  toggleFacultyStatus,
  toggleStudentStatus,
  updateAdminStatus,
  updateAttendanceSessionStatus,
  updateClassroomBeacon,
  updateFacultyByAdmin,
  updateStudentByAdmin,
  updateSubject,
  updateTimetableSlot,
  type FaceEmbeddingMetadata,
} from '../services/firestoreService';
import type {
  AdminUser,
  AttendanceRecord,
  AttendanceSession,
  AuditLog,
  ClassSection,
  Classroom,
  Department,
  FacultyMember,
  StudentRecord,
  SubjectRecord,
  TimetableSlot,
  VerificationLog,
} from '../types/attendance';

type AdminTab = 'overview' | 'infrastructure' | 'users' | 'academics' | 'logs';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function formatAdminError(err: unknown, fallback = 'Action failed.'): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string };
    if (parsed.error) return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
  } catch {
    // plain text error
  }
  return raw || fallback;
}

interface ConfirmAction {
  title: string;
  description: string;
  confirmLabel: string;
  onConfirm: () => Promise<void>;
}

export function AdminDashboard() {
  const { user } = useAuth();
  const [tab, setTab] = useState<AdminTab>('overview');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);

  const [departments, setDepartments] = useState<Department[]>([]);
  const [classes, setClasses] = useState<ClassSection[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [faculty, setFaculty] = useState<FacultyMember[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [biometricsMeta, setBiometricsMeta] = useState<FaceEmbeddingMetadata[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [timetable, setTimetable] = useState<TimetableSlot[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [vLogs, setVLogs] = useState<VerificationLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Security Config state
  const [similarityThreshold, setSimilarityThreshold] = useState(0.78);
  const [minTemporalVar, setMinTemporalVar] = useState(0.005);
  const [minDepthParallax, setMinDepthParallax] = useState(0.03);
  const [minQualityScore, setMinQualityScore] = useState(0.25);

  // Infrastructure Forms
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');

  const [clsDeptId, setClsDeptId] = useState('');
  const [clsYear, setClsYear] = useState(3);
  const [clsSem, setClsSem] = useState(5);
  const [clsSec, setClsSec] = useState('A');

  const [roomName, setRoomName] = useState('');
  const [roomFloor, setRoomFloor] = useState('First Floor');
  const [roomDeptId, setRoomDeptId] = useState('');
  const [roomDimensions, setRoomDimensions] = useState('36ft × 28ft (1,008 sq ft)');
  const [roomBeaconId, setRoomBeaconId] = useState('');
  const [roomBeaconStatus, setRoomBeaconStatus] = useState<'PENDING_HARDWARE' | 'CONFIGURED' | 'UNCONFIGURED'>('PENDING_HARDWARE');
  const [beaconUuid, setBeaconUuid] = useState('f7826da6-4fa2-4e98-8024-bc5b71e0893e');
  const [major, setMajor] = useState(2);
  const [minor, setMinor] = useState(103);
  const [rssiThreshold, setRssiThreshold] = useState(-78);
  const [editingClassroom, setEditingClassroom] = useState<Classroom | null>(null);

  // Users & Governance Forms
  const [facName, setFacName] = useState('');
  const [facCode, setFacCode] = useState('');
  const [facEmail, setFacEmail] = useState('');
  const [facDeptId, setFacDeptId] = useState('');
  const [facPassword, setFacPassword] = useState('');
  const [facUid, setFacUid] = useState('');
  const [editingFaculty, setEditingFaculty] = useState<FacultyMember | null>(null);
  const [editFacPassword, setEditFacPassword] = useState('');

  const [stuUsn, setStuUsn] = useState('');
  const [stuName, setStuName] = useState('');
  const [stuEmail, setStuEmail] = useState('');
  const [stuPhone, setStuPhone] = useState('');
  const [stuDeptId, setStuDeptId] = useState('');
  const [stuClassId, setStuClassId] = useState('');
  const [stuUid, setStuUid] = useState('');
  const [stuPassword, setStuPassword] = useState('');
  const [editingStudent, setEditingStudent] = useState<StudentRecord | null>(null);
  const [editStuPassword, setEditStuPassword] = useState('');
  const [enrollingStudent, setEnrollingStudent] = useState<StudentRecord | null>(null);
  const [linkingFaculty, setLinkingFaculty] = useState<FacultyMember | null>(null);
  const [facultyUidInput, setFacultyUidInput] = useState('');

  const [admUid, setAdmUid] = useState('');
  const [admName, setAdmName] = useState('');
  const [admEmail, setAdmEmail] = useState('');

  // Academics Forms
  const [subName, setSubName] = useState('');
  const [subCode, setSubCode] = useState('');
  const [subFacId, setSubFacId] = useState('');
  const [subClassId, setSubClassId] = useState('');
  const [editingSubject, setEditingSubject] = useState<SubjectRecord | null>(null);

  const [ttSubId, setTtSubId] = useState('');
  const [ttRoomId, setTtRoomId] = useState('');
  const [ttDay, setTtDay] = useState(1);
  const [ttStart, setTtStart] = useState('09:00');
  const [ttEnd, setTtEnd] = useState('09:50');
  const [editingTimetable, setEditingTimetable] = useState<TimetableSlot | null>(null);

  // Reports Filters
  const [filterStudentId, setFilterStudentId] = useState('');
  const [filterFacultyId, setFilterFacultyId] = useState('');
  const [filterSubjectId, setFilterSubjectId] = useState('');
  const [filterClassroomId, setFilterClassroomId] = useState('');
  const [filterDate, setFilterDate] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [
        depts,
        cls,
        rms,
        facs,
        stus,
        admList,
        bioMeta,
        subs,
        tt,
        ses,
        recs,
        vl,
        al,
        savedSecCfg,
      ] = await Promise.all([
        listDepartments(),
        listClasses(),
        listClassrooms(),
        listFaculty(),
        listStudents(),
        listAdmins(),
        listFaceEmbeddingsMetadata(),
        listSubjects(),
        listTimetable(),
        listAttendanceSessions(),
        listAllAttendanceRecords(),
        listVerificationLogs(),
        listAuditLogs(),
        getSecurityConfig().catch(() => null),
      ]);

      setDepartments(depts);
      setClasses(cls);
      setClassrooms(rms);
      setFaculty(facs);
      setStudents(stus);
      setAdmins(admList);
      setBiometricsMeta(bioMeta);
      setSubjects(subs);
      setTimetable(tt);
      setSessions(ses);
      setRecords(recs);
      setVLogs(vl);
      setAuditLogs(al);

      setClsDeptId((p) => (p && depts.some((d) => d.id === p) ? p : depts[0]?.id || ''));
      setFacDeptId((p) => (p && depts.some((d) => d.id === p) ? p : depts[0]?.id || ''));
      setRoomDeptId((p) => (p && depts.some((d) => d.id === p) ? p : depts[0]?.id || ''));
      setStuDeptId((p) => (p && depts.some((d) => d.id === p) ? p : depts[0]?.id || ''));
      setSubClassId((p) => (p && cls.some((c) => c.id === p) ? p : cls[0]?.id || ''));
      setStuClassId((p) => (p && cls.some((c) => c.id === p) ? p : cls[0]?.id || ''));
      setSubFacId((p) => (p && facs.some((f) => f.id === p) ? p : facs[0]?.id || ''));
      setTtSubId((p) => (p && subs.some((s) => s.id === p) ? p : subs[0]?.id || ''));
      setTtRoomId((p) => (p && rms.some((r) => r.id === p) ? p : rms[0]?.id || ''));

      if (savedSecCfg) {
        setSimilarityThreshold(savedSecCfg.faceSimilarityThreshold);
        setMinTemporalVar(savedSecCfg.minTemporalVariance);
        setMinDepthParallax(savedSecCfg.minDepthParallax);
        setMinQualityScore(savedSecCfg.minQualityScore);
      } else {
        try {
          const cfgRes = await authFetch('/api/config/security');
          if (cfgRes.ok) {
            const cfg = (await cfgRes.json()) as {
              faceSimilarityThreshold: number;
              padThresholds: {
                minTemporalVariance: number;
                minDepthParallax: number;
                minQualityScore?: number;
              };
            };
            setSimilarityThreshold(cfg.faceSimilarityThreshold);
            setMinTemporalVar(cfg.padThresholds.minTemporalVariance);
            setMinDepthParallax(cfg.padThresholds.minDepthParallax);
            if (typeof cfg.padThresholds.minQualityScore === 'number') {
              setMinQualityScore(cfg.padThresholds.minQualityScore);
            }
          }
        } catch {
          // ignore transient config fetch error
        }
      }
    } catch (err) {
      let msg = err instanceof Error ? err.message : 'Unable to load admin data.';
      try {
        const parsed = JSON.parse(msg) as { error?: string; path?: string };
        if (parsed.error) msg = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
      } catch {
        // plain string
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleInitCampus = async () => {
    if (!user) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const result = await initializeCampusCatalog(user.uid, user.email || '');
      await loadData();
      setMessage(
        result.createdCount > 0
          ? `Campus catalog initialized: created ${result.createdCount} baseline records (${result.existingCount} already present).`
          : `Campus catalog verified: all ${result.existingCount} baseline records (CSE, Year 3 Sem 5 Sec A, Rooms G101–F102, Subjects) are already present.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Initialization failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSecurityThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    setMessage(null);
    setError(null);

    if (
      !Number.isFinite(similarityThreshold) ||
      similarityThreshold < 0.55 ||
      similarityThreshold > 0.96
    ) {
      setError('Cosine Match Min must be between 0.55 and 0.96.');
      return;
    }
    if (
      !Number.isFinite(minTemporalVar) ||
      minTemporalVar < 0.001 ||
      minTemporalVar > 0.1
    ) {
      setError('PAD Motion Min must be between 0.001 and 0.100.');
      return;
    }
    if (
      !Number.isFinite(minDepthParallax) ||
      minDepthParallax < 0.01 ||
      minDepthParallax > 0.3
    ) {
      setError('PAD 3D Depth Min must be between 0.01 and 0.30.');
      return;
    }
    if (
      !Number.isFinite(minQualityScore) ||
      minQualityScore < 0.15 ||
      minQualityScore > 0.85
    ) {
      setError('Min Quality Score must be between 0.15 and 0.85.');
      return;
    }

    setBusy(true);
    try {
      await saveSecurityConfig({
        faceSimilarityThreshold: Number(similarityThreshold.toFixed(3)),
        minTemporalVariance: Number(minTemporalVar.toFixed(4)),
        minDepthParallax: Number(minDepthParallax.toFixed(3)),
        minQualityScore: Number(minQualityScore.toFixed(2)),
        updatedBy: user?.email || user?.uid || 'admin',
      });

      const res = await authFetch('/api/config/security', {
        method: 'POST',
        body: JSON.stringify({
          faceSimilarityThreshold: Number(similarityThreshold.toFixed(3)),
          padThresholds: {
            minTemporalVariance: Number(minTemporalVar.toFixed(4)),
            minDepthParallax: Number(minDepthParallax.toFixed(3)),
            minQualityScore: Number(minQualityScore.toFixed(2)),
          },
        }),
      });
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Failed to synchronize thresholds to server.');
      }

      if (user) {
        await logAuditAction({
          actorUid: user.uid,
          actorEmail: user.email || '',
          action: 'UPDATE_SECURITY_THRESHOLDS',
          entityType: 'system_config',
          entityId: 'security',
          reason: `Threshold=${similarityThreshold}, PAD_Var=${minTemporalVar}, PAD_Depth=${minDepthParallax}, Quality=${minQualityScore}`,
        });
      }
      await loadData();
      setMessage('Biometric and liveness security thresholds persisted and synchronized.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Threshold update failed.');
    } finally {
      setBusy(false);
    }
  };

  const filteredRecords = useMemo(() => {
    return records.filter((rec) => {
      const ses = sessions.find((s) => s.id === rec.sessionId);
      if (filterStudentId && rec.studentId !== filterStudentId) return false;
      if (filterSubjectId && rec.subjectId !== filterSubjectId) return false;
      if (filterFacultyId && ses?.facultyId !== filterFacultyId) return false;
      if (filterClassroomId && ses?.classroomId !== filterClassroomId) return false;
      if (filterDate && ses?.sessionDate !== filterDate) return false;
      return true;
    });
  }, [
    records,
    sessions,
    filterStudentId,
    filterFacultyId,
    filterSubjectId,
    filterClassroomId,
    filterDate,
  ]);

  const handleExportMasterCsv = () => {
    const rows = [
      [
        'Session ID',
        'Date',
        'Classroom',
        'Faculty',
        'Subject',
        'Student USN',
        'Student Name',
        'Status',
        'Verification',
        'Correction Reason',
      ],
      ...filteredRecords.map((rec) => {
        const stu = students.find((s) => s.id === rec.studentId);
        const sub = subjects.find((s) => s.id === rec.subjectId);
        const ses = sessions.find((s) => s.id === rec.sessionId);
        const rm = classrooms.find((r) => r.id === ses?.classroomId);
        const fac = faculty.find((f) => f.id === ses?.facultyId);
        return [
          rec.sessionId,
          ses?.sessionDate || '',
          rm?.roomName || ses?.classroomId || '',
          fac?.fullName || ses?.facultyId || '',
          sub?.subjectName || rec.subjectId,
          stu?.usn || rec.studentId,
          stu?.fullName || '',
          rec.status,
          rec.verificationStatus,
          rec.correctionReason || '',
        ];
      }),
    ];
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vericampus_attendance_report.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-3 text-sm text-slate-300">
        <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        <span>Loading administration console...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Administration Console</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Campus infrastructure, BLE beacons, user governance, timetable, and audit logs
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { id: 'overview', label: 'Overview', icon: Sliders },
            { id: 'infrastructure', label: 'Rooms & Beacons', icon: Radio },
            { id: 'users', label: 'Users & Biometrics', icon: Users },
            { id: 'academics', label: 'Subjects & Timetable', icon: BookOpen },
            { id: 'logs', label: 'Reports & Audits', icon: FileText },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as AdminTab)}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'bg-[#111C33] border border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {item.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={busy}
            title="Refresh database records"
            className="min-h-[40px] px-3 py-2 rounded-xl bg-[#111C33] border border-slate-800 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)} className="text-emerald-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-rose-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {tab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Students', val: students.length },
              { label: 'Faculty', val: faculty.length },
              { label: 'BLE Classrooms', val: classrooms.length },
              { label: 'Attendance Records', val: records.length },
            ].map((kpi) => (
              <div
                key={kpi.label}
                className="rounded-2xl bg-[#111C33] border border-slate-800 p-5"
              >
                <span className="text-xs text-slate-400 block">{kpi.label}</span>
                <span className="text-2xl font-bold text-white font-mono tabular-nums mt-1 block">
                  {kpi.val}
                </span>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4">
              <div className="flex items-center gap-2 text-blue-400">
                <Sparkles className="w-5 h-5" />
                <h2 className="text-base font-semibold text-white">Campus Starter Catalog</h2>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Initialize the baseline college structure: CSE Department, Year 3 Sem 5 Sec A, Ground Floor rooms G101–G102 and First Floor rooms F101–F102 with BLE beacon configs, Dr. Anita Rao (Faculty ID: <span className="font-mono">FAC001</span>), Java &amp; OS subjects, and starter Timetable periods. Safe and idempotent on repeated runs.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInitCampus()}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-medium flex items-center gap-2"
              >
                {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Building2 className="w-4 h-4" />}
                Initialize Campus Catalog
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveSecurityThresholds(e)}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 space-y-4"
            >
              <div className="flex items-center gap-2 text-blue-400">
                <Shield className="w-5 h-5" />
                <h2 className="text-base font-semibold text-white">Configurable Security Thresholds</h2>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-300 block">Cosine Match Min</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0.55}
                    max={0.96}
                    value={similarityThreshold}
                    onChange={(e) => setSimilarityThreshold(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300 block">PAD Motion Min</span>
                  <input
                    type="number"
                    step="0.001"
                    min={0.001}
                    max={0.1}
                    value={minTemporalVar}
                    onChange={(e) => setMinTemporalVar(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300 block">PAD 3D Depth Min</span>
                  <input
                    type="number"
                    step="0.01"
                    min={0.01}
                    max={0.3}
                    value={minDepthParallax}
                    onChange={(e) => setMinDepthParallax(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300 block">Min Quality</span>
                  <input
                    type="number"
                    step="0.05"
                    min={0.15}
                    max={0.85}
                    value={minQualityScore}
                    onChange={(e) => setMinQualityScore(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-sm font-medium text-white"
              >
                Save Security Thresholds
              </button>
            </form>
          </div>

          <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-blue-400">
                <Database className="w-5 h-5" />
                <h2 className="text-base font-semibold text-white">
                  Connected Firebase Project &amp; Firestore Database
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-2 text-xs">
                <div>
                  <span className="text-slate-400 block">Project ID</span>
                  <span className="font-mono text-white">{firebaseConfig.projectId}</span>
                </div>
                <div>
                  <span className="text-slate-400 block">Firestore Database ID</span>
                  <span className="font-mono text-blue-300 break-all">
                    {firebaseConfig.firestoreDatabaseId}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 block">Auth Domain &amp; Config File</span>
                  <span className="font-mono text-slate-200">
                    {firebaseConfig.authDomain} (<span className="text-slate-400">firebase-applet-config.json</span>)
                  </span>
                </div>
              </div>
            </div>
            <a
              href={`https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data`}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-4 py-2.5 rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 text-xs font-semibold flex items-center gap-2 shrink-0 self-start lg:self-center"
            >
              <ExternalLink className="w-4 h-4" />
              Open Firestore Database in Firebase Console
            </a>
          </div>
        </div>
      )}

      {tab === 'infrastructure' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  const id = await createDepartment({
                    departmentName: deptName,
                    departmentCode: deptCode,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'CREATE_DEPARTMENT',
                      entityType: 'departments',
                      entityId: id,
                      reason: `Created department ${deptCode.toUpperCase()} (${deptName})`,
                    });
                  }
                  setDeptName('');
                  setDeptCode('');
                  await loadData();
                  setMessage('Department created successfully.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Department creation failed.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Add Department</h2>
              <div className="grid grid-cols-3 gap-2">
                <input
                  required
                  placeholder="Code (CSE)"
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value.toUpperCase())}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                />
                <input
                  required
                  placeholder="Department Name"
                  value={deptName}
                  onChange={(e) => setDeptName(e.target.value)}
                  className="col-span-2 min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
              >
                Create Department
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  const id = await createClassSection({
                    departmentId: clsDeptId,
                    year: clsYear,
                    semester: clsSem,
                    section: clsSec,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'CREATE_CLASS_SECTION',
                      entityType: 'classes',
                      entityId: id,
                      reason: `Created Year ${clsYear} Sem ${clsSem} Sec ${clsSec}`,
                    });
                  }
                  await loadData();
                  setMessage('Class section created.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Class creation failed.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Add Class & Section</h2>
              <select
                value={clsDeptId}
                onChange={(e) => setClsDeptId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.departmentCode} · {d.departmentName}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={clsYear}
                  onChange={(e) => setClsYear(Number(e.target.value))}
                  placeholder="Year"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
                <input
                  type="number"
                  min={1}
                  max={12}
                  value={clsSem}
                  onChange={(e) => setClsSem(Number(e.target.value))}
                  placeholder="Sem"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
                <input
                  required
                  value={clsSec}
                  onChange={(e) => setClsSec(e.target.value.toUpperCase())}
                  placeholder="Sec"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !clsDeptId}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
              >
                Create Class Section
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  const id = await createClassroom({
                    roomName,
                    floor: roomFloor,
                    departmentId: roomDeptId || undefined,
                    dimensions: roomDimensions,
                    beaconId: roomBeaconId || `BCN-${roomName}`,
                    beaconConfigStatus: roomBeaconStatus,
                    beaconUuid,
                    major,
                    minor,
                    rssiThreshold,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'REGISTER_CLASSROOM',
                      entityType: 'classrooms',
                      entityId: id,
                      reason: `Registered classroom ${roomName} (${roomFloor}) with beacon ${roomBeaconId || `BCN-${roomName}`}`,
                    });
                  }
                  setRoomName('');
                  setRoomBeaconId('');
                  await loadData();
                  setMessage('Classroom and BLE beacon configuration saved.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Classroom creation failed.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Register Classroom BLE Beacon</h2>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <input
                  required
                  placeholder="Room (F103)"
                  value={roomName}
                  onChange={(e) => setRoomName(e.target.value.toUpperCase())}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
                <input
                  required
                  placeholder="Building / Floor"
                  value={roomFloor}
                  onChange={(e) => setRoomFloor(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <select
                  value={roomDeptId}
                  onChange={(e) => setRoomDeptId(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                >
                  <option value="">Shared / Any Dept</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.departmentCode}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="Dimensions (e.g. 40ft x 30ft)"
                  value={roomDimensions}
                  onChange={(e) => setRoomDimensions(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs">
                <input
                  placeholder="Beacon ID (e.g. BCN-F103)"
                  value={roomBeaconId}
                  onChange={(e) => setRoomBeaconId(e.target.value.toUpperCase())}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
                <select
                  value={roomBeaconStatus}
                  onChange={(e) =>
                    setRoomBeaconStatus(
                      e.target.value as 'PENDING_HARDWARE' | 'CONFIGURED' | 'UNCONFIGURED',
                    )
                  }
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                >
                  <option value="PENDING_HARDWARE">Pending Hardware</option>
                  <option value="CONFIGURED">Configured</option>
                  <option value="UNCONFIGURED">Unconfigured</option>
                </select>
              </div>
              <input
                required
                placeholder="Beacon UUID"
                value={beaconUuid}
                onChange={(e) => setBeaconUuid(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
              />
              <div className="grid grid-cols-3 gap-2 text-xs">
                <input
                  type="number"
                  value={major}
                  onChange={(e) => setMajor(Number(e.target.value))}
                  placeholder="Major"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
                <input
                  type="number"
                  value={minor}
                  onChange={(e) => setMinor(Number(e.target.value))}
                  placeholder="Minor"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
                <input
                  type="number"
                  min={-100}
                  max={-20}
                  value={rssiThreshold}
                  onChange={(e) => setRssiThreshold(Number(e.target.value))}
                  placeholder="Min RSSI"
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white font-mono"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Register Classroom & Beacon
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">Registered Classrooms &amp; Beacons</h2>
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  {classrooms.length} rooms
                </span>
              </div>
              {classrooms.length === 0 ? (
                <p className="text-xs text-slate-400 py-8 text-center">
                  No classrooms registered yet. Add one using the form or initialize the starter catalog from Overview.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2 pr-3 font-medium">Room / ID</th>
                        <th className="py-2 pr-3 font-medium">Floor &amp; Dept</th>
                        <th className="py-2 pr-3 font-medium">Beacon Config</th>
                        <th className="py-2 pr-3 font-medium">Status</th>
                        <th className="py-2 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {classrooms.map((rm) => {
                        const dept = departments.find((d) => d.id === rm.departmentId);
                        const cfgStatus = rm.beaconConfigStatus || 'PENDING_HARDWARE';
                        return (
                          <tr key={rm.id}>
                            <td className="py-3 pr-3">
                              <span className="font-mono font-semibold text-white block">
                                {rm.roomName}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">{rm.id}</span>
                            </td>
                            <td className="py-3 pr-3">
                              <span className="text-slate-200 block">{rm.floor}</span>
                              <span className="text-[11px] text-slate-400 block">
                                {dept ? dept.departmentCode : 'Shared'}
                                {rm.dimensions ? ` · ${rm.dimensions}` : ''}
                              </span>
                            </td>
                            <td className="py-3 pr-3">
                              <span className="font-mono tabular-nums text-blue-300 block">
                                {rm.beaconId || `BCN-${rm.roomName}`} · Maj {rm.major} / Min {rm.minor}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400 block truncate max-w-[200px]">
                                RSSI ≥ {rm.rssiThreshold} dBm · {rm.beaconUuid}
                              </span>
                            </td>
                            <td className="py-3 pr-3">
                              <span
                                className={`font-medium block ${
                                  cfgStatus === 'CONFIGURED'
                                    ? 'text-emerald-400'
                                    : cfgStatus === 'PENDING_HARDWARE'
                                      ? 'text-amber-300'
                                      : 'text-slate-400'
                                }`}
                              >
                                {cfgStatus}
                              </span>
                              <span className="text-[11px] text-slate-500">{rm.status}</span>
                            </td>
                            <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setEditingClassroom(rm)}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 inline-flex items-center gap-1"
                              >
                                <Edit3 className="w-3 h-3" />
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    title: `Delete Classroom ${rm.roomName}?`,
                                    description: `This will permanently delete classroom ${rm.roomName} (${rm.id}) and its BLE beacon mapping.`,
                                    confirmLabel: 'Delete Classroom',
                                    onConfirm: async () => {
                                      await deleteClassroom(rm.id);
                                      if (user) {
                                        await logAuditAction({
                                          actorUid: user.uid,
                                          actorEmail: user.email || '',
                                          action: 'DELETE_CLASSROOM',
                                          entityType: 'classrooms',
                                          entityId: rm.id,
                                          reason: `Deleted classroom ${rm.roomName}`,
                                        });
                                      }
                                      await loadData();
                                      setMessage(`Classroom ${rm.roomName} deleted.`);
                                    },
                                  })
                                }
                                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                Delete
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

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Departments</h3>
                  <span className="text-xs font-mono text-slate-400">{departments.length}</span>
                </div>
                {departments.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3">No departments created yet.</p>
                ) : (
                  <div className="divide-y divide-slate-800 text-xs">
                    {departments.map((d) => (
                      <div key={d.id} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-blue-300">{d.departmentCode}</span>
                          <p className="text-slate-200 truncate">{d.departmentName}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              title: `Delete Department ${d.departmentCode}?`,
                              description: `Removes ${d.departmentName} (${d.id}). Ensure no classes depend on it.`,
                              confirmLabel: 'Delete Department',
                              onConfirm: async () => {
                                await deleteDepartment(d.id);
                                await loadData();
                                setMessage(`Department ${d.departmentCode} deleted.`);
                              },
                            })
                          }
                          className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 shrink-0"
                          title="Delete department"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Class Sections</h3>
                  <span className="text-xs font-mono text-slate-400">{classes.length}</span>
                </div>
                {classes.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3">No class sections created yet.</p>
                ) : (
                  <div className="divide-y divide-slate-800 text-xs">
                    {classes.map((c) => {
                      const dept = departments.find((d) => d.id === c.departmentId);
                      return (
                        <div key={c.id} className="py-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-semibold text-white">
                              {dept?.departmentCode || c.departmentId} · Year {c.year} Sem {c.semester} Sec {c.section}
                            </span>
                            <p className="font-mono text-[11px] text-slate-500 truncate">{c.id}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                title: `Delete Class Sec ${c.section}?`,
                                description: `Removes Year ${c.year} Sem ${c.semester} Sec ${c.section} (${c.id}).`,
                                confirmLabel: 'Delete Section',
                                onConfirm: async () => {
                                  await deleteClassSection(c.id);
                                  await loadData();
                                  setMessage(`Class section deleted.`);
                                },
                              })
                            }
                            className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 shrink-0"
                            title="Delete section"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-4 space-y-6">
            {/* Add Student */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  let passwordHash: string | undefined;
                  if (stuPassword.trim()) {
                    if (stuPassword.length < 6) {
                      throw new Error('Student password must be at least 6 characters.');
                    }
                    const hashRes = await authFetch('/api/auth/hash-password', {
                      method: 'POST',
                      body: JSON.stringify({ password: stuPassword }),
                    });
                    const hashJson = (await hashRes.json()) as { passwordHash?: string; error?: string };
                    if (!hashRes.ok || !hashJson.passwordHash) {
                      throw new Error(hashJson.error || 'Could not hash student password.');
                    }
                    passwordHash = hashJson.passwordHash;
                  }

                  const id = await registerStudentRecord({
                    uid: stuUid.trim(),
                    usn: stuUsn,
                    fullName: stuName,
                    email: stuEmail,
                    phone: stuPhone,
                    departmentId: stuDeptId,
                    classId: stuClassId,
                    passwordHash,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'CREATE_STUDENT_BY_ADMIN',
                      entityType: 'students',
                      entityId: id,
                      reason: `Registered student ${stuUsn.toUpperCase()} (${stuName})`,
                    });
                  }
                  setStuUsn('');
                  setStuName('');
                  setStuEmail('');
                  setStuPhone('');
                  setStuUid('');
                  setStuPassword('');
                  await loadData();
                  setMessage(`Student ${stuUsn.toUpperCase()} added.`);
                } catch (err) {
                  let msg = err instanceof Error ? err.message : 'Student creation failed.';
                  try {
                    const parsed = JSON.parse(msg) as { error?: string; path?: string };
                    if (parsed.error) msg = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
                  } catch {
                    // plain string
                  }
                  setError(msg);
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Add Student</h2>
              {(departments.length === 0 || classes.length === 0) && (
                <p className="text-[11px] text-amber-300">
                  Create a Department &amp; Class Section first (or initialize starter catalog from Overview).
                </p>
              )}
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="USN (1BI23CS045)"
                  value={stuUsn}
                  onChange={(e) => setStuUsn(e.target.value.toUpperCase())}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                />
                <input
                  required
                  placeholder="Full Name"
                  value={stuName}
                  onChange={(e) => setStuName(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  type="email"
                  placeholder="Student Email"
                  value={stuEmail}
                  onChange={(e) => setStuEmail(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                />
                <input
                  required
                  minLength={7}
                  placeholder="Phone (+91 9876543210)"
                  value={stuPhone}
                  onChange={(e) => setStuPhone(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                />
              </div>
              <select
                value={stuDeptId}
                onChange={(e) => {
                  const nextDept = e.target.value;
                  setStuDeptId(nextDept);
                  const first = classes.find((c) => c.departmentId === nextDept);
                  if (first) setStuClassId(first.id);
                }}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.departmentCode} · {d.departmentName}
                  </option>
                ))}
              </select>
              <select
                value={stuClassId}
                onChange={(e) => setStuClassId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {classes
                  .filter((c) => !stuDeptId || c.departmentId === stuDeptId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      Year {c.year} · Sem {c.semester} · Sec {c.section}
                    </option>
                  ))}
              </select>
              <input
                type="password"
                minLength={6}
                placeholder="Student Password (optional, min 6 chars)"
                value={stuPassword}
                onChange={(e) => setStuPassword(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              />
              <input
                placeholder="Firebase Auth UID (optional)"
                value={stuUid}
                onChange={(e) => setStuUid(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
              />
              <button
                type="submit"
                disabled={busy || !stuDeptId || !stuClassId}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium"
              >
                Create Student Record
              </button>
            </form>

            {/* Add Faculty */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  let passwordHash: string | undefined;
                  if (facPassword.trim()) {
                    if (facPassword.length < 6) {
                      throw new Error('Faculty password must be at least 6 characters.');
                    }
                    const hashRes = await authFetch('/api/auth/hash-password', {
                      method: 'POST',
                      body: JSON.stringify({ password: facPassword }),
                    });
                    const hashJson = (await hashRes.json()) as { passwordHash?: string; error?: string };
                    if (!hashRes.ok || !hashJson.passwordHash) {
                      throw new Error(hashJson.error || 'Could not hash password.');
                    }
                    passwordHash = hashJson.passwordHash;
                  }

                  const id = await createFacultyMember({
                    fullName: facName,
                    facultyCode: facCode,
                    email: facEmail,
                    departmentId: facDeptId,
                    passwordHash,
                    uid: facUid,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'CREATE_FACULTY',
                      entityType: 'faculty',
                      entityId: id,
                      reason: `Added faculty ${facName} (${facCode || id})`,
                    });
                  }
                  setFacName('');
                  setFacCode('');
                  setFacEmail('');
                  setFacPassword('');
                  setFacUid('');
                  await loadData();
                  setMessage('Faculty member added.');
                } catch (err) {
                  setError(formatAdminError(err, 'Faculty creation failed.'));
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Add Faculty Member</h2>
              <div className="grid grid-cols-2 gap-2">
                <input
                  required
                  placeholder="Faculty ID (FAC101)"
                  value={facCode}
                  onChange={(e) => setFacCode(e.target.value.toUpperCase())}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                />
                <input
                  required
                  placeholder="Full Name"
                  value={facName}
                  onChange={(e) => setFacName(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                />
              </div>
              <input
                required
                type="email"
                placeholder="Faculty Email"
                value={facEmail}
                onChange={(e) => setFacEmail(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              />
              <select
                value={facDeptId}
                onChange={(e) => setFacDeptId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.departmentCode} · {d.departmentName}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="password"
                  minLength={6}
                  placeholder="Login Password (optional)"
                  value={facPassword}
                  onChange={(e) => setFacPassword(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                />
                <input
                  placeholder="Auth UID (optional)"
                  value={facUid}
                  onChange={(e) => setFacUid(e.target.value)}
                  className="min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                />
              </div>
              <button
                type="submit"
                disabled={busy || !facDeptId}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium"
              >
                Create Faculty
              </button>
            </form>

            {/* Assign Admin Role */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setBusy(true);
                setError(null);
                try {
                  await grantAdminRole({ uid: admUid, name: admName, email: admEmail });
                  setAdmUid('');
                  setAdmName('');
                  setAdmEmail('');
                  await loadData();
                  setMessage('Administrator role assigned.');
                } catch (err) {
                  setError(err instanceof Error ? err.message : 'Admin assignment failed.');
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Assign Administrator Role</h2>
              <input
                required
                placeholder="Firebase Auth UID"
                value={admUid}
                onChange={(e) => setAdmUid(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
              />
              <input
                required
                placeholder="Administrator Name"
                value={admName}
                onChange={(e) => setAdmName(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              />
              <input
                required
                type="email"
                placeholder="Verified Google Email"
                value={admEmail}
                onChange={(e) => setAdmEmail(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[42px] rounded-xl border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 text-blue-200 text-xs font-medium"
              >
                Grant Admin Access
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 space-y-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">Students & Biometric Governance</h2>
                <span className="text-xs text-slate-400 font-mono tabular-nums">
                  {students.length} students
                </span>
              </div>
              {students.length === 0 ? (
                <p className="text-xs text-slate-400 py-6 text-center">
                  No students registered yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 text-slate-400">
                      <tr>
                        <th className="py-2 pr-3 font-medium">USN & Name</th>
                        <th className="py-2 pr-3 font-medium">Class</th>
                        <th className="py-2 pr-3 font-medium">Biometric Metadata</th>
                        <th className="py-2 pr-3 font-medium">Account</th>
                        <th className="py-2 font-medium text-right">Controls</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {students.map((stu) => {
                        const cls = classes.find((c) => c.id === stu.classId);
                        const meta = biometricsMeta.find((m) => m.studentId === stu.id);
                        return (
                          <tr key={stu.id}>
                            <td className="py-3 pr-3">
                              <span className="font-semibold text-white block">{stu.fullName}</span>
                              <span className="font-mono text-[11px] text-slate-400">{stu.usn}</span>
                            </td>
                            <td className="py-3 pr-3 text-slate-300">
                              {cls ? `Y${cls.year} S${cls.semester} ${cls.section}` : stu.classId}
                            </td>
                            <td className="py-3 pr-3">
                              <span
                                className={`font-medium block ${
                                  stu.enrollmentStatus === 'ENROLLED'
                                    ? 'text-emerald-400'
                                    : stu.enrollmentStatus === 'REVOKED'
                                      ? 'text-rose-400'
                                      : 'text-amber-300'
                                }`}
                              >
                                {stu.enrollmentStatus}
                              </span>
                              {meta && (
                                <span className="text-[11px] font-mono text-slate-400 block">
                                  {meta.sampleCount} samples · {meta.modelVersion}
                                </span>
                              )}
                            </td>
                            <td
                              className={`py-3 pr-3 font-medium ${
                                stu.status === 'ACTIVE' ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {stu.status}
                            </td>
                            <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setEnrollingStudent(stu)}
                                className="px-2.5 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:bg-blue-600/35 inline-flex items-center gap-1"
                              >
                                <Camera className="w-3 h-3" />
                                Live Capture
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingStudent(stu);
                                  setEditStuPassword('');
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={async () => {
                                  setBusy(true);
                                  setError(null);
                                  try {
                                    const nextStatus = stu.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
                                    await toggleStudentStatus(stu.id, nextStatus);
                                    await loadData();
                                    setMessage(`Student ${stu.usn} set to ${nextStatus}.`);
                                  } catch (err) {
                                    setError(formatAdminError(err, 'Could not update student status.'));
                                  } finally {
                                    setBusy(false);
                                  }
                                }}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-slate-200"
                              >
                                {stu.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                              </button>
                              {stu.enrollmentStatus === 'ENROLLED' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmAction({
                                      title: `Revoke Biometric Template for ${stu.usn}?`,
                                      description:
                                        'This deletes the encrypted facial template and requires the student to re-enroll before marking attendance.',
                                      confirmLabel: 'Revoke Template',
                                      onConfirm: async () => {
                                        await deleteStudentFaceEmbedding(stu.id);
                                        if (user) {
                                          await logAuditAction({
                                            actorUid: user.uid,
                                            actorEmail: user.email || '',
                                            action: 'REVOKE_BIOMETRIC_TEMPLATE',
                                            entityType: 'face_embeddings',
                                            entityId: stu.id,
                                            reason: `Revoked biometric template for ${stu.usn}`,
                                          });
                                        }
                                        await loadData();
                                        setMessage(`Biometric template revoked for ${stu.usn}.`);
                                      },
                                    })
                                  }
                                  className="px-2.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-300 hover:bg-amber-500/10"
                                >
                                  Revoke Face
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmAction({
                                    title: `Delete Student ${stu.usn}?`,
                                    description: `Permanently deletes ${stu.fullName} (${stu.usn}), contact metadata, and biometric template.`,
                                    confirmLabel: 'Delete Student',
                                    onConfirm: async () => {
                                      await deleteStudentRecord(stu.id, stu.uid);
                                      if (user) {
                                        await logAuditAction({
                                          actorUid: user.uid,
                                          actorEmail: user.email || '',
                                          action: 'DELETE_STUDENT',
                                          entityType: 'students',
                                          entityId: stu.id,
                                          reason: `Deleted student ${stu.usn}`,
                                        });
                                      }
                                      await loadData();
                                      setMessage(`Student ${stu.usn} deleted.`);
                                    },
                                  })
                                }
                                className="px-2 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 inline-flex items-center"
                                title="Delete student"
                              >
                                <Trash2 className="w-3 h-3" />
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

            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h2 className="text-base font-semibold text-white">Faculty Directory</h2>
              {faculty.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No faculty members added yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {faculty.map((f) => (
                    <div key={f.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="font-medium text-white">
                          {f.fullName}
                          {f.facultyCode && (
                            <span className="ml-2 font-mono text-blue-300">({f.facultyCode})</span>
                          )}
                        </p>
                        <p className="text-slate-400 font-mono">
                          {f.id} · {f.uid ? `UID: ${f.uid}` : 'No UID linked'}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingFaculty(f);
                            setEditFacPassword('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 inline-flex items-center gap-1"
                        >
                          <Edit3 className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setLinkingFaculty(f);
                            setFacultyUidInput(f.uid || '');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-blue-500/40 text-blue-200 hover:bg-blue-500/10 inline-flex items-center gap-1"
                        >
                          <Link2 className="w-3 h-3" />
                          Link UID
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            setError(null);
                            try {
                              const nextStatus = f.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
                              await toggleFacultyStatus(f.id, nextStatus);
                              await loadData();
                              setMessage(`Faculty ${f.fullName} set to ${nextStatus}.`);
                            } catch (err) {
                              setError(formatAdminError(err, 'Could not update faculty status.'));
                            } finally {
                              setBusy(false);
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                        >
                          {f.status}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              title: `Delete Faculty ${f.fullName}?`,
                              description: `Removes ${f.fullName} (${f.id}) and revokes faculty portal binding.`,
                              confirmLabel: 'Delete Faculty',
                              onConfirm: async () => {
                                await deleteFacultyMember(f.id, f.uid);
                                if (user) {
                                  await logAuditAction({
                                    actorUid: user.uid,
                                    actorEmail: user.email || '',
                                    action: 'DELETE_FACULTY',
                                    entityType: 'faculty',
                                    entityId: f.id,
                                    reason: `Deleted faculty ${f.fullName}`,
                                  });
                                }
                                await loadData();
                                setMessage(`Faculty ${f.fullName} deleted.`);
                              },
                            })
                          }
                          className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                          title="Delete faculty"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h2 className="text-base font-semibold text-white">Administrators</h2>
              <div className="divide-y divide-slate-800 text-xs">
                {admins.map((adm) => (
                  <div key={adm.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-white">{adm.name}</p>
                      <p className="text-slate-400 font-mono">
                        {adm.email} · {adm.uid}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          setError(null);
                          try {
                            const nextStatus = adm.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
                            await updateAdminStatus(adm.uid, nextStatus);
                            await loadData();
                            setMessage(`Administrator ${adm.email} set to ${nextStatus}.`);
                          } catch (err) {
                            setError(formatAdminError(err, 'Could not update administrator status.'));
                          } finally {
                            setBusy(false);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                      >
                        {adm.status}
                      </button>
                      {adm.uid !== user?.uid && (
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              title: `Remove Admin Role for ${adm.email}?`,
                              description: 'This user will immediately lose access to the Administration Console.',
                              confirmLabel: 'Remove Admin',
                              onConfirm: async () => {
                                await removeAdminRole(adm.uid);
                                await loadData();
                                setMessage(`Removed admin role for ${adm.email}.`);
                              },
                            })
                          }
                          className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === 'academics' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 space-y-6">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!subFacId || !subClassId) {
                  setError('Create at least one Faculty member and one Class Section before adding a subject.');
                  return;
                }
                setBusy(true);
                setError(null);
                setMessage(null);
                try {
                  const id = await createSubject({
                    subjectName: subName,
                    subjectCode: subCode,
                    facultyId: subFacId,
                    classId: subClassId,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'CREATE_SUBJECT',
                      entityType: 'subjects',
                      entityId: id,
                      reason: `Added subject ${subCode.toUpperCase()} (${subName})`,
                    });
                  }
                  setSubName('');
                  setSubCode('');
                  await loadData();
                  setTtSubId(id);
                  setMessage('Subject created and selected in Timetable Scheduler below.');
                } catch (err) {
                  setError(formatAdminError(err, 'Subject creation failed.'));
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Add Subject</h2>
              {(faculty.length === 0 || classes.length === 0) && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                  {faculty.length === 0 && classes.length === 0
                    ? 'Missing Faculty & Class Section. Add them or click Initialize Campus Catalog from Overview.'
                    : faculty.length === 0
                      ? 'Add a Faculty member under Users & Biometrics first.'
                      : 'Add a Class Section under Rooms & Beacons first.'}
                </div>
              )}
              <input
                required
                placeholder="Subject Name (e.g., Java Programming)"
                value={subName}
                onChange={(e) => setSubName(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              />
              <input
                required
                placeholder="Subject Code (CS501)"
                value={subCode}
                onChange={(e) => setSubCode(e.target.value.toUpperCase())}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
              />
              <select
                value={subFacId}
                onChange={(e) => setSubFacId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {faculty.length === 0 && <option value="">No faculty available</option>}
                {faculty.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fullName}{f.facultyCode ? ` (${f.facultyCode})` : ''}
                  </option>
                ))}
              </select>
              <select
                value={subClassId}
                onChange={(e) => setSubClassId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {classes.length === 0 && <option value="">No class sections available</option>}
                {classes.map((c) => {
                  const dept = departments.find((d) => d.id === c.departmentId);
                  return (
                    <option key={c.id} value={c.id}>
                      {dept?.departmentCode || 'Dept'} · Year {c.year} · Sem {c.semester} · Sec {c.section}
                    </option>
                  );
                })}
              </select>
              <button
                type="submit"
                disabled={busy || !subFacId || !subClassId}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium"
              >
                Create Subject
              </button>
            </form>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                setMessage(null);
                const sub = subjects.find((s) => s.id === ttSubId);
                if (!sub || !ttRoomId) {
                  setError('Select a valid Subject and Classroom before adding a timetable period.');
                  return;
                }
                if (!ttStart || !ttEnd || ttEnd <= ttStart) {
                  setError('Period End Time must be later than Start Time.');
                  return;
                }
                setBusy(true);
                try {
                  const id = await createTimetableSlot({
                    subjectId: sub.id,
                    classroomId: ttRoomId,
                    facultyId: sub.facultyId,
                    classId: sub.classId,
                    dayOfWeek: ttDay,
                    startTime: ttStart,
                    endTime: ttEnd,
                  });
                  if (user) {
                    await logAuditAction({
                      actorUid: user.uid,
                      actorEmail: user.email || '',
                      action: 'CREATE_TIMETABLE_SLOT',
                      entityType: 'timetable',
                      entityId: id,
                      reason: `Scheduled ${sub.subjectCode} on ${DAYS[ttDay]} ${ttStart}-${ttEnd}`,
                    });
                  }
                  await loadData();
                  setMessage(`Added ${sub.subjectName} (${DAYS[ttDay]} ${ttStart}–${ttEnd}) to timetable.`);
                } catch (err) {
                  setError(formatAdminError(err, 'Timetable creation failed.'));
                } finally {
                  setBusy(false);
                }
              }}
              className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3"
            >
              <h2 className="text-base font-semibold text-white">Schedule Timetable Period</h2>
              {(subjects.length === 0 || classrooms.length === 0) && (
                <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                  {subjects.length === 0 && classrooms.length === 0
                    ? 'Add a Subject above and register a Classroom under Rooms & Beacons first.'
                    : subjects.length === 0
                      ? 'Add at least one Subject above before scheduling a period.'
                      : 'Register at least one Classroom under Rooms & Beacons first.'}
                </div>
              )}
              <select
                value={ttSubId}
                onChange={(e) => setTtSubId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {subjects.length === 0 && <option value="">No subjects available</option>}
                {subjects.map((s) => {
                  const cls = classes.find((c) => c.id === s.classId);
                  return (
                    <option key={s.id} value={s.id}>
                      {s.subjectName} ({s.subjectCode}){cls ? ` · Sem ${cls.semester} ${cls.section}` : ''}
                    </option>
                  );
                })}
              </select>
              {ttSubId && (() => {
                const sel = subjects.find((s) => s.id === ttSubId);
                const fac = faculty.find((f) => f.id === sel?.facultyId);
                const cls = classes.find((c) => c.id === sel?.classId);
                if (!sel) return null;
                return (
                  <p className="text-[11px] text-slate-400">
                    Faculty: <span className="text-slate-200">{fac?.fullName || sel.facultyId}</span> · Class:{' '}
                    <span className="text-slate-200">
                      {cls ? `Year ${cls.year} Sem ${cls.semester} Sec ${cls.section}` : sel.classId}
                    </span>
                  </p>
                );
              })()}
              <select
                value={ttRoomId}
                onChange={(e) => setTtRoomId(e.target.value)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {classrooms.length === 0 && <option value="">No classrooms available</option>}
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    Room {c.roomName} ({c.floor})
                  </option>
                ))}
              </select>
              <select
                value={ttDay}
                onChange={(e) => setTtDay(Number(e.target.value))}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
              >
                {DAYS.map((d, idx) => (
                  <option key={d} value={idx}>
                    {d}
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>Start Time</span>
                  <input
                    required
                    type="time"
                    value={ttStart}
                    onChange={(e) => setTtStart(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                  />
                </label>
                <label className="space-y-1 text-[11px] text-slate-400">
                  <span>End Time</span>
                  <input
                    required
                    type="time"
                    value={ttEnd}
                    onChange={(e) => setTtEnd(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs font-mono text-white"
                  />
                </label>
              </div>
              <button
                type="submit"
                disabled={busy || !ttSubId || !ttRoomId}
                className="w-full min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-medium"
              >
                Add Timetable Period
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <h2 className="text-base font-semibold text-white">Subjects Directory</h2>
              {subjects.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No subjects configured yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {subjects.map((sub) => {
                    const fac = faculty.find((f) => f.id === sub.facultyId);
                    const cls = classes.find((c) => c.id === sub.classId);
                    const dept = departments.find((d) => d.id === cls?.departmentId);
                    return (
                      <div key={sub.id} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-white">
                            {sub.subjectName}{' '}
                            <span className="font-mono text-blue-300">({sub.subjectCode})</span>
                          </p>
                          <p className="text-slate-400">
                            {fac?.fullName || sub.facultyId} · {dept?.departmentCode || ''}{' '}
                            {cls ? `Year ${cls.year} Sem ${cls.semester} Sec ${cls.section}` : sub.classId}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setEditingSubject(sub)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                title: `Delete Subject ${sub.subjectCode}?`,
                                description: `Removes ${sub.subjectName} from the catalog.`,
                                confirmLabel: 'Delete Subject',
                                onConfirm: async () => {
                                  await deleteSubject(sub.id);
                                  await loadData();
                                  setMessage(`Subject ${sub.subjectCode} deleted.`);
                                },
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <h2 className="text-base font-semibold text-white">Published Timetable</h2>
              {timetable.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No timetable slots published yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {timetable
                    .slice()
                    .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime))
                    .map((slot) => {
                      const sub = subjects.find((s) => s.id === slot.subjectId);
                      const rm = classrooms.find((c) => c.id === slot.classroomId);
                      const fac = faculty.find((f) => f.id === slot.facultyId);
                      const cls = classes.find((c) => c.id === slot.classId);
                      return (
                        <div key={slot.id} className="py-3 flex justify-between items-center gap-3">
                          <div>
                            <p className="font-semibold text-white">
                              {DAYS[slot.dayOfWeek]} · {sub?.subjectName || slot.subjectId}{' '}
                              {sub?.subjectCode && (
                                <span className="font-mono text-blue-300">({sub.subjectCode})</span>
                              )}
                            </p>
                            <p className="text-slate-400">
                              {fac?.fullName || slot.facultyId} · Room {rm?.roomName || slot.classroomId}
                              {cls ? ` · Sem ${cls.semester} Sec ${cls.section}` : ''}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span className="font-mono tabular-nums text-blue-300">
                              {slot.startTime}–{slot.endTime}
                            </span>
                            <button
                              type="button"
                              onClick={() => setEditingTimetable(slot)}
                              className="px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({
                                  title: 'Delete Timetable Slot?',
                                  description: `Remove ${DAYS[slot.dayOfWeek]} ${slot.startTime}–${slot.endTime} for ${sub?.subjectName || slot.subjectId}.`,
                                  confirmLabel: 'Delete Slot',
                                  onConfirm: async () => {
                                    await deleteTimetableSlot(slot.id);
                                    await loadData();
                                    setMessage('Timetable slot removed.');
                                  },
                                })
                              }
                              className="p-1.5 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                              title="Delete slot"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === 'logs' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">Reports, Verification & Audit Trail</h2>
            <button
              type="button"
              onClick={handleExportMasterCsv}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium flex items-center gap-1.5 self-start sm:self-auto"
            >
              <Download className="w-4 h-4" />
              Export Filtered CSV ({filteredRecords.length})
            </button>
          </div>

          {/* Filterable Attendance Records */}
          <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-white">Attendance Records</h3>
              <button
                type="button"
                onClick={() => {
                  setFilterStudentId('');
                  setFilterFacultyId('');
                  setFilterSubjectId('');
                  setFilterClassroomId('');
                  setFilterDate('');
                }}
                className="text-xs text-blue-400 hover:underline"
              >
                Reset Filters
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
              <select
                value={filterStudentId}
                onChange={(e) => setFilterStudentId(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                <option value="">All Students</option>
                {students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.usn} · {s.fullName}
                  </option>
                ))}
              </select>
              <select
                value={filterFacultyId}
                onChange={(e) => setFilterFacultyId(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                <option value="">All Faculty</option>
                {faculty.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fullName}
                  </option>
                ))}
              </select>
              <select
                value={filterSubjectId}
                onChange={(e) => setFilterSubjectId(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                <option value="">All Subjects</option>
                {subjects.map((sub) => (
                  <option key={sub.id} value={sub.id}>
                    {sub.subjectCode} · {sub.subjectName}
                  </option>
                ))}
              </select>
              <select
                value={filterClassroomId}
                onChange={(e) => setFilterClassroomId(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                <option value="">All Classrooms</option>
                {classrooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    Room {rm.roomName}
                  </option>
                ))}
              </select>
              <input
                type="date"
                value={filterDate}
                onChange={(e) => setFilterDate(e.target.value)}
                className="min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
              />
            </div>

            {filteredRecords.length === 0 ? (
              <p className="text-xs text-slate-400 py-6 text-center">
                No attendance records match the current filters.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Student</th>
                      <th className="py-2 pr-3 font-medium">Subject</th>
                      <th className="py-2 pr-3 font-medium">Room / Faculty</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium">Verification</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredRecords.map((rec) => {
                      const stu = students.find((s) => s.id === rec.studentId);
                      const sub = subjects.find((s) => s.id === rec.subjectId);
                      const ses = sessions.find((s) => s.id === rec.sessionId);
                      const rm = classrooms.find((r) => r.id === ses?.classroomId);
                      const fac = faculty.find((f) => f.id === ses?.facultyId);
                      return (
                        <tr key={rec.id}>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-slate-300">
                            {ses?.sessionDate || '—'}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className="font-medium text-white block">
                              {stu?.fullName || rec.studentId}
                            </span>
                            <span className="font-mono text-[11px] text-slate-400">
                              {stu?.usn || ''}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-200">
                            {sub?.subjectName || rec.subjectId}
                          </td>
                          <td className="py-2.5 pr-3 text-slate-400">
                            {rm?.roomName || ses?.classroomId || '—'} · {fac?.fullName || '—'}
                          </td>
                          <td
                            className={`py-2.5 pr-3 font-semibold ${
                              rec.status === 'PRESENT'
                                ? 'text-emerald-400'
                                : rec.status === 'EXCUSED'
                                  ? 'text-amber-300'
                                  : 'text-rose-400'
                            }`}
                          >
                            {rec.status}
                          </td>
                          <td className="py-2.5 font-mono text-slate-300">
                            {rec.verificationStatus}
                            {rec.correctionReason ? ` · ${rec.correctionReason}` : ''}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-white">Attendance Sessions ({sessions.length})</h3>
            </div>
            {sessions.length === 0 ? (
              <p className="text-xs text-slate-400 py-4">No attendance sessions created yet.</p>
            ) : (
              <div className="overflow-x-auto max-h-72 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Date &amp; Window</th>
                      <th className="py-2 pr-3 font-medium">Subject</th>
                      <th className="py-2 pr-3 font-medium">Room</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {sessions.map((ses) => {
                      const sub = subjects.find((s) => s.id === ses.subjectId);
                      const rm = classrooms.find((c) => c.id === ses.classroomId);
                      return (
                        <tr key={ses.id}>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">
                            {ses.sessionDate} · {ses.startTime}–{ses.endTime}
                          </td>
                          <td className="py-2.5 pr-3 text-white font-medium">
                            {sub?.subjectName || ses.subjectId}
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-slate-300">
                            {rm?.roomName || ses.classroomId}
                          </td>
                          <td
                            className={`py-2.5 pr-3 font-semibold ${
                              ses.status === 'OPEN'
                                ? 'text-emerald-400'
                                : ses.status === 'CANCELLED'
                                  ? 'text-amber-300'
                                  : 'text-slate-400'
                            }`}
                          >
                            {ses.status}
                          </td>
                          <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={async () => {
                                setBusy(true);
                                setError(null);
                                try {
                                  const nextStatus = ses.status === 'OPEN' ? 'CLOSED' : 'OPEN';
                                  await updateAttendanceSessionStatus(ses.id, nextStatus);
                                  await loadData();
                                  setMessage(`Attendance session marked ${nextStatus}.`);
                                } catch (err) {
                                  setError(formatAdminError(err, 'Could not update attendance session status.'));
                                } finally {
                                  setBusy(false);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 disabled:opacity-50 text-slate-200"
                            >
                              {ses.status === 'OPEN' ? 'Close' : 'Reopen'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({
                                  title: 'Delete Attendance Session?',
                                  description: `Deletes session ${ses.sessionDate} ${ses.startTime}–${ses.endTime}.`,
                                  confirmLabel: 'Delete Session',
                                  onConfirm: async () => {
                                    await deleteAttendanceSession(ses.id);
                                    await loadData();
                                    setMessage('Session deleted.');
                                  },
                                })
                              }
                              className="px-2 py-1 rounded-lg border border-rose-500/40 text-rose-300 hover:bg-rose-500/10"
                            >
                              Delete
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

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-blue-400" />
                Verification Pipeline Logs
              </h3>
              <div className="divide-y divide-slate-800 text-xs max-h-96 overflow-y-auto">
                {vLogs.length === 0 ? (
                  <p className="text-slate-400 py-4">No verification attempts logged yet.</p>
                ) : (
                  vLogs.map((log) => (
                    <div key={log.id} className="py-2.5 space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="font-mono text-white">{log.studentId}</span>
                        <span className="font-mono text-slate-400">
                          BLE:{log.beaconStatus} · LIV:{log.livenessStatus} · FACE:{log.faceMatchStatus}
                        </span>
                      </div>
                      {typeof log.similarityScore === 'number' && (
                        <p className="text-[11px] font-mono text-blue-300">
                          Cosine similarity: {(log.similarityScore * 100).toFixed(1)}%
                        </p>
                      )}
                      {log.failureReason && <p className="text-rose-300">{log.failureReason}</p>}
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h3 className="text-base font-semibold text-white flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" />
                Immutable Audit Logs
              </h3>
              <div className="divide-y divide-slate-800 text-xs max-h-96 overflow-y-auto">
                {auditLogs.length === 0 ? (
                  <p className="text-slate-400 py-4">No audit entries recorded yet.</p>
                ) : (
                  auditLogs.map((aud) => (
                    <div key={aud.id} className="py-2.5 space-y-1">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold text-blue-300">{aud.action}</span>
                        <span className="font-mono text-slate-400">{aud.entityType}</span>
                      </div>
                      <p className="text-slate-300">{aud.reason}</p>
                      <p className="text-[11px] text-slate-500 font-mono">
                        Actor: {aud.actorEmail || aud.actorUid}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Classroom Modal */}
      {editingClassroom && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await updateClassroomBeacon(editingClassroom.id, {
                  roomName: editingClassroom.roomName.trim().toUpperCase(),
                  floor: editingClassroom.floor.trim(),
                  departmentId: editingClassroom.departmentId || '',
                  dimensions: editingClassroom.dimensions || '',
                  beaconId: editingClassroom.beaconId || '',
                  beaconConfigStatus: editingClassroom.beaconConfigStatus || 'PENDING_HARDWARE',
                  beaconUuid: editingClassroom.beaconUuid.trim(),
                  major: Number(editingClassroom.major),
                  minor: Number(editingClassroom.minor),
                  rssiThreshold: Number(editingClassroom.rssiThreshold),
                  status: editingClassroom.status,
                });
                if (user) {
                  await logAuditAction({
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    action: 'UPDATE_CLASSROOM',
                    entityType: 'classrooms',
                    entityId: editingClassroom.id,
                    reason: `Updated room ${editingClassroom.roomName} and beacon settings`,
                  });
                }
                setEditingClassroom(null);
                await loadData();
                setMessage('Classroom and BLE beacon updated.');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Classroom update failed.');
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-lg rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4"
          >
            <h3 className="text-base font-semibold text-white">
              Edit Classroom · {editingClassroom.id}
            </h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="space-y-1">
                <span className="text-slate-300">Room Number</span>
                <input
                  required
                  value={editingClassroom.roomName}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, roomName: e.target.value.toUpperCase() })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Building / Floor</span>
                <input
                  required
                  value={editingClassroom.floor}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, floor: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Department</span>
                <select
                  value={editingClassroom.departmentId || ''}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, departmentId: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                >
                  <option value="">Shared</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.departmentCode}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Dimensions / Area</span>
                <input
                  value={editingClassroom.dimensions || ''}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, dimensions: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Beacon ID</span>
                <input
                  value={editingClassroom.beaconId || ''}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, beaconId: e.target.value.toUpperCase() })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Beacon Status</span>
                <select
                  value={editingClassroom.beaconConfigStatus || 'PENDING_HARDWARE'}
                  onChange={(e) =>
                    setEditingClassroom({
                      ...editingClassroom,
                      beaconConfigStatus: e.target.value as 'PENDING_HARDWARE' | 'CONFIGURED' | 'UNCONFIGURED',
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                >
                  <option value="PENDING_HARDWARE">PENDING_HARDWARE</option>
                  <option value="CONFIGURED">CONFIGURED</option>
                  <option value="UNCONFIGURED">UNCONFIGURED</option>
                </select>
              </label>
            </div>
            <label className="space-y-1 text-xs block">
              <span className="text-slate-300">Beacon UUID</span>
              <input
                required
                value={editingClassroom.beaconUuid}
                onChange={(e) =>
                  setEditingClassroom({ ...editingClassroom, beaconUuid: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
              />
            </label>
            <div className="grid grid-cols-4 gap-2 text-xs">
              <label className="space-y-1">
                <span className="text-slate-300">Major</span>
                <input
                  type="number"
                  value={editingClassroom.major}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, major: Number(e.target.value) })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Minor</span>
                <input
                  type="number"
                  value={editingClassroom.minor}
                  onChange={(e) =>
                    setEditingClassroom({ ...editingClassroom, minor: Number(e.target.value) })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Min RSSI</span>
                <input
                  type="number"
                  min={-100}
                  max={-20}
                  value={editingClassroom.rssiThreshold}
                  onChange={(e) =>
                    setEditingClassroom({
                      ...editingClassroom,
                      rssiThreshold: Number(e.target.value),
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-300">Room Status</span>
                <select
                  value={editingClassroom.status}
                  onChange={(e) =>
                    setEditingClassroom({
                      ...editingClassroom,
                      status: e.target.value as 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE',
                    })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="MAINTENANCE">MAINTENANCE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </select>
              </label>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingClassroom(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium"
              >
                Save Classroom
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Student Modal */}
      {editingStudent && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await updateStudentByAdmin(editingStudent.id, {
                  fullName: editingStudent.fullName,
                  departmentId: editingStudent.departmentId,
                  classId: editingStudent.classId,
                  uid: editingStudent.uid || '',
                });
                if (editStuPassword.trim()) {
                  if (editStuPassword.length < 6) {
                    throw new Error('New password must be at least 6 characters.');
                  }
                  const hashRes = await authFetch('/api/auth/hash-password', {
                    method: 'POST',
                    body: JSON.stringify({ password: editStuPassword }),
                  });
                  const hashJson = (await hashRes.json()) as { passwordHash?: string; error?: string };
                  if (!hashRes.ok || !hashJson.passwordHash) {
                    throw new Error(hashJson.error || 'Could not hash new password.');
                  }
                  await setStudentPassword(editingStudent.id, hashJson.passwordHash);
                }
                if (user) {
                  await logAuditAction({
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    action: 'UPDATE_STUDENT',
                    entityType: 'students',
                    entityId: editingStudent.id,
                    reason: `Updated student ${editingStudent.usn}${editStuPassword.trim() ? ' (including password reset)' : ''}`,
                  });
                }
                const updatedUsn = editingStudent.usn;
                setEditingStudent(null);
                setEditStuPassword('');
                await loadData();
                setMessage(`Student ${updatedUsn} updated.`);
              } catch (err) {
                setError(formatAdminError(err, 'Student update failed.'));
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4 text-xs"
          >
            <h3 className="text-base font-semibold text-white">
              Edit Student · {editingStudent.usn}
            </h3>
            <label className="space-y-1 block">
              <span className="text-slate-300">Full Name</span>
              <input
                required
                value={editingStudent.fullName}
                onChange={(e) =>
                  setEditingStudent({ ...editingStudent, fullName: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Department</span>
              <select
                value={editingStudent.departmentId}
                onChange={(e) =>
                  setEditingStudent({ ...editingStudent, departmentId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.departmentCode} · {d.departmentName}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Class / Section</span>
              <select
                value={editingStudent.classId}
                onChange={(e) =>
                  setEditingStudent({ ...editingStudent, classId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    Year {c.year} · Sem {c.semester} · Sec {c.section}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Firebase Auth UID</span>
              <input
                value={editingStudent.uid || ''}
                onChange={(e) =>
                  setEditingStudent({ ...editingStudent, uid: e.target.value })
                }
                placeholder="Link user UID"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Reset Student Login Password (optional)</span>
              <input
                type="password"
                minLength={6}
                value={editStuPassword}
                onChange={(e) => setEditStuPassword(e.target.value)}
                placeholder="Leave blank to keep existing password"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              />
            </label>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => {
                  setEditingStudent(null);
                  setEditStuPassword('');
                }}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Save Student
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Subject Modal */}
      {editingSubject && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await updateSubject(editingSubject.id, {
                  subjectName: editingSubject.subjectName,
                  subjectCode: editingSubject.subjectCode,
                  facultyId: editingSubject.facultyId,
                  classId: editingSubject.classId,
                });
                setEditingSubject(null);
                await loadData();
                setMessage('Subject updated.');
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Subject update failed.');
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4 text-xs"
          >
            <h3 className="text-base font-semibold text-white">
              Edit Subject · {editingSubject.id}
            </h3>
            <label className="space-y-1 block">
              <span className="text-slate-300">Subject Name</span>
              <input
                required
                value={editingSubject.subjectName}
                onChange={(e) =>
                  setEditingSubject({ ...editingSubject, subjectName: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Subject Code</span>
              <input
                required
                value={editingSubject.subjectCode}
                onChange={(e) =>
                  setEditingSubject({
                    ...editingSubject,
                    subjectCode: e.target.value.toUpperCase(),
                  })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Assigned Faculty</span>
              <select
                value={editingSubject.facultyId}
                onChange={(e) =>
                  setEditingSubject({ ...editingSubject, facultyId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {faculty.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fullName}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Class / Section</span>
              <select
                value={editingSubject.classId}
                onChange={(e) =>
                  setEditingSubject({ ...editingSubject, classId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    Year {c.year} · Sem {c.semester} · Sec {c.section}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingSubject(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Save Subject
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Faculty Modal */}
      {editingFaculty && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                let passwordHash: string | undefined;
                if (editFacPassword.trim()) {
                  if (editFacPassword.length < 6) {
                    throw new Error('New password must be at least 6 characters.');
                  }
                  const hashRes = await authFetch('/api/auth/hash-password', {
                    method: 'POST',
                    body: JSON.stringify({ password: editFacPassword }),
                  });
                  const hashJson = (await hashRes.json()) as { passwordHash?: string; error?: string };
                  if (!hashRes.ok || !hashJson.passwordHash) {
                    throw new Error(hashJson.error || 'Could not hash new password.');
                  }
                  passwordHash = hashJson.passwordHash;
                }
                await updateFacultyByAdmin(editingFaculty.id, {
                  fullName: editingFaculty.fullName,
                  facultyCode: editingFaculty.facultyCode || '',
                  departmentId: editingFaculty.departmentId,
                  uid: editingFaculty.uid || '',
                  passwordHash,
                });
                if (user) {
                  await logAuditAction({
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    action: 'UPDATE_FACULTY',
                    entityType: 'faculty',
                    entityId: editingFaculty.id,
                    reason: `Updated faculty profile ${editingFaculty.fullName}`,
                  });
                }
                setEditingFaculty(null);
                setEditFacPassword('');
                await loadData();
                setMessage('Faculty profile updated.');
              } catch (err) {
                setError(formatAdminError(err, 'Faculty update failed.'));
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4 text-xs"
          >
            <h3 className="text-base font-semibold text-white">
              Edit Faculty · {editingFaculty.id}
            </h3>
            <label className="space-y-1 block">
              <span className="text-slate-300">Unique Faculty ID</span>
              <input
                value={editingFaculty.facultyCode || ''}
                onChange={(e) =>
                  setEditingFaculty({
                    ...editingFaculty,
                    facultyCode: e.target.value.toUpperCase(),
                  })
                }
                placeholder="FAC101"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Full Name</span>
              <input
                required
                value={editingFaculty.fullName}
                onChange={(e) =>
                  setEditingFaculty({ ...editingFaculty, fullName: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Department</span>
              <select
                value={editingFaculty.departmentId}
                onChange={(e) =>
                  setEditingFaculty({ ...editingFaculty, departmentId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.departmentCode} · {d.departmentName}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Firebase Auth UID</span>
              <input
                value={editingFaculty.uid || ''}
                onChange={(e) =>
                  setEditingFaculty({ ...editingFaculty, uid: e.target.value })
                }
                placeholder="Link Google Auth UID"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
              />
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Reset Faculty Login Password (optional)</span>
              <input
                type="password"
                minLength={6}
                value={editFacPassword}
                onChange={(e) => setEditFacPassword(e.target.value)}
                placeholder="Leave blank to keep existing password"
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              />
            </label>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingFaculty(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Save Faculty
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Timetable Period Modal */}
      {editingTimetable && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                const sub = subjects.find((s) => s.id === editingTimetable.subjectId);
                await updateTimetableSlot(editingTimetable.id, {
                  subjectId: editingTimetable.subjectId,
                  classroomId: editingTimetable.classroomId,
                  facultyId: sub?.facultyId || editingTimetable.facultyId,
                  classId: sub?.classId || editingTimetable.classId,
                  dayOfWeek: editingTimetable.dayOfWeek,
                  startTime: editingTimetable.startTime,
                  endTime: editingTimetable.endTime,
                });
                if (user) {
                  await logAuditAction({
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    action: 'UPDATE_TIMETABLE_SLOT',
                    entityType: 'timetable',
                    entityId: editingTimetable.id,
                    reason: `Updated timetable slot ${DAYS[editingTimetable.dayOfWeek]} ${editingTimetable.startTime}-${editingTimetable.endTime}`,
                  });
                }
                setEditingTimetable(null);
                await loadData();
                setMessage('Timetable period updated.');
              } catch (err) {
                setError(formatAdminError(err, 'Timetable update failed.'));
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4 text-xs"
          >
            <h3 className="text-base font-semibold text-white">
              Edit Timetable Period · {editingTimetable.id}
            </h3>
            <label className="space-y-1 block">
              <span className="text-slate-300">Subject</span>
              <select
                value={editingTimetable.subjectId}
                onChange={(e) =>
                  setEditingTimetable({ ...editingTimetable, subjectId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.subjectName} ({s.subjectCode})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Classroom</span>
              <select
                value={editingTimetable.classroomId}
                onChange={(e) =>
                  setEditingTimetable({ ...editingTimetable, classroomId: e.target.value })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {classrooms.map((c) => (
                  <option key={c.id} value={c.id}>
                    Room {c.roomName} ({c.floor})
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 block">
              <span className="text-slate-300">Day of Week</span>
              <select
                value={editingTimetable.dayOfWeek}
                onChange={(e) =>
                  setEditingTimetable({
                    ...editingTimetable,
                    dayOfWeek: Number(e.target.value),
                  })
                }
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-white"
              >
                {DAYS.map((d, idx) => (
                  <option key={d} value={idx}>
                    {d}
                  </option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 block">
                <span className="text-slate-300">Start Time</span>
                <input
                  required
                  type="time"
                  value={editingTimetable.startTime}
                  onChange={(e) =>
                    setEditingTimetable({ ...editingTimetable, startTime: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-slate-300">End Time</span>
                <input
                  required
                  type="time"
                  value={editingTimetable.endTime}
                  onChange={(e) =>
                    setEditingTimetable({ ...editingTimetable, endTime: e.target.value })
                  }
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
                />
              </label>
            </div>
            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={() => setEditingTimetable(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Save Period
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Confirmation Dialog */}
      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4">
            <h3 className="text-base font-semibold text-white">{confirmAction.title}</h3>
            <p className="text-xs text-slate-300 leading-relaxed">{confirmAction.description}</p>
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmAction(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 text-xs font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    await confirmAction.onConfirm();
                    setConfirmAction(null);
                  } catch (err) {
                    setError(formatAdminError(err, 'Action failed.'));
                  } finally {
                    setBusy(false);
                  }
                }}
                className="flex-1 min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium"
              >
                {confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Link Faculty UID Modal */}
      {linkingFaculty && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError(null);
              try {
                await linkFacultyUid(
                  linkingFaculty.id,
                  facultyUidInput,
                  linkingFaculty.departmentId,
                );
                if (user) {
                  await logAuditAction({
                    actorUid: user.uid,
                    actorEmail: user.email || '',
                    action: 'LINK_FACULTY_UID',
                    entityType: 'faculty',
                    entityId: linkingFaculty.id,
                    reason: `Linked Firebase UID ${facultyUidInput.trim()} to ${linkingFaculty.fullName}`,
                  });
                }
                setLinkingFaculty(null);
                setFacultyUidInput('');
                await loadData();
                setMessage(`Linked Firebase Auth UID to ${linkingFaculty.fullName}.`);
              } catch (err) {
                setError(formatAdminError(err, 'Could not link faculty UID.'));
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-4 text-xs"
          >
            <h3 className="text-base font-semibold text-white">
              Link Faculty Auth UID · {linkingFaculty.fullName}
            </h3>
            <p className="text-slate-400">
              Bind a verified Google user&apos;s Firebase Auth UID so they can access the Faculty Console.
            </p>
            <input
              required
              placeholder="Firebase Auth UID"
              value={facultyUidInput}
              onChange={(e) => setFacultyUidInput(e.target.value)}
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 font-mono text-white"
            />
            {user && (
              <button
                type="button"
                onClick={() => setFacultyUidInput(user.uid)}
                className="text-[11px] text-blue-400 hover:underline"
              >
                Use my UID ({user.uid})
              </button>
            )}
            <div className="flex gap-3 pt-1">
              <button
                type="button"
                onClick={() => setLinkingFaculty(null)}
                className="flex-1 min-h-[42px] rounded-xl border border-slate-700 text-slate-300 font-medium"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[42px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-medium"
              >
                Link UID
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Kiosk Live Face Capture & Biometric Enrollment Modal */}
      {enrollingStudent && user && (
        <BiometricEnrollmentModal
          student={enrollingStudent}
          uid={enrollingStudent.uid || user.uid}
          onClose={() => setEnrollingStudent(null)}
          onCompleted={async () => {
            await loadData();
            setMessage(`Live face biometric template enrolled for ${enrollingStudent.usn}.`);
          }}
        />
      )}
    </div>
  );
}
