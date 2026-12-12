import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type {
  AdminUser,
  AttendanceRecord,
  AttendanceSession,
  AuditLog,
  ClassSection,
  Classroom,
  Department,
  FaceEmbeddingDoc,
  FacultyMember,
  StudentRecord,
  SubjectRecord,
  SystemSecurityConfig,
  TimetableSlot,
  VerificationLog,
} from '../types/attendance';

export interface FaceEmbeddingMetadata {
  id: string;
  studentId: string;
  uid: string;
  modelVersion: string;
  sampleCount: number;
  consentAccepted: boolean;
  consentTimestamp?: unknown;
  enrollmentStatus: 'ENROLLED' | 'REVOKED';
  updatedAt?: unknown;
}

export function makeSafeId(prefix: string, raw?: string): string {
  const clean = (raw || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 96);
  return `${prefix}_${clean}`;
}

export async function ensureBootstrapAdminRecord(
  uid: string,
  email: string,
  displayName?: string | null,
): Promise<void> {
  try {
    const [adminSnap, sentinelSnap] = await Promise.all([
      getDoc(doc(db, 'admins', uid)),
      getDoc(doc(db, 'system', 'admin_bootstrap')),
    ]);
    if (adminSnap.exists() && sentinelSnap.exists()) return;

    const batch = writeBatch(db);
    if (!sentinelSnap.exists()) {
      batch.set(doc(db, 'system', 'admin_bootstrap'), {
        claimedByUid: uid,
        claimedEmail: email.toLowerCase(),
        createdAt: serverTimestamp(),
      });
    }
    if (!adminSnap.exists()) {
      batch.set(doc(db, 'admins', uid), {
        uid,
        name: displayName?.trim() || email.split('@')[0] || 'System Administrator',
        email: email.toLowerCase(),
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch {
    // Non-blocking: primary harikam500@gmail.com email rule still grants admin access
  }
}

export async function bootstrapInitialAdmin(
  uid: string,
  email: string,
  displayName?: string | null,
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'system', 'admin_bootstrap'), {
      claimedByUid: uid,
      claimedEmail: email.toLowerCase(),
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'admins', uid), {
      uid,
      name: displayName?.trim() || email.split('@')[0] || 'Primary Administrator',
      email: email.toLowerCase(),
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await logAuditAction({
      actorUid: uid,
      actorEmail: email,
      action: 'BOOTSTRAP_INITIAL_ADMIN',
      entityType: 'admins',
      entityId: uid,
      reason: 'Initial administrator role provisioned via single-use bootstrap sentinel.',
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'system/admin_bootstrap');
  }
}

export async function resolveUserRoles(
  uid: string,
  email: string | null,
  displayName?: string | null,
) {
  try {
    const isBootstrapEmail = email?.toLowerCase() === 'harikam500@gmail.com';
    const [adminSnap, facultyLookupSnap, studentLookupSnap, bootstrapSnap] =
      await Promise.all([
        getDoc(doc(db, 'admins', uid)).catch(() => null),
        getDoc(doc(db, 'faculty_by_uid', uid)).catch(() => null),
        getDoc(doc(db, 'students_by_uid', uid)).catch(() => null),
        getDoc(doc(db, 'system', 'admin_bootstrap')).catch(() => null),
      ]);

    const hasActiveAdminDoc = Boolean(
      adminSnap?.exists() && adminSnap.data().status === 'ACTIVE',
    );
    const isAdmin = isBootstrapEmail || hasActiveAdminDoc;

    if (isBootstrapEmail && email) {
      void ensureBootstrapAdminRecord(uid, email, displayName);
    }

    const facultyId = facultyLookupSnap?.exists()
      ? (facultyLookupSnap.data().entityId as string)
      : null;
    const studentId = studentLookupSnap?.exists()
      ? (studentLookupSnap.data().entityId as string)
      : null;

    let studentProfile: StudentRecord | null = null;
    if (studentId) {
      const sSnap = await getDoc(doc(db, 'students', studentId));
      if (sSnap.exists()) {
        studentProfile = {
          id: sSnap.id,
          ...(sSnap.data() as Omit<StudentRecord, 'id'>),
        };
      }
    }

    let facultyProfile: FacultyMember | null = null;
    if (facultyId) {
      const fSnap = await getDoc(doc(db, 'faculty', facultyId));
      if (fSnap.exists()) {
        facultyProfile = {
          id: fSnap.id,
          ...(fSnap.data() as Omit<FacultyMember, 'id'>),
        };
      }
    }

    return {
      isAdmin,
      facultyId,
      studentId,
      studentProfile,
      facultyProfile,
      adminBootstrapClaimed: isBootstrapEmail || Boolean(bootstrapSnap?.exists()),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
}

export async function listAdmins(): Promise<AdminUser[]> {
  try {
    const snap = await getDocs(query(collection(db, 'admins'), limit(50)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<AdminUser, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'admins');
  }
}

export async function grantAdminRole(data: {
  uid: string;
  name: string;
  email: string;
}): Promise<void> {
  const cleanUid = data.uid.trim();
  try {
    await setDoc(doc(db, 'admins', cleanUid), {
      uid: cleanUid,
      name: data.name.trim(),
      email: data.email.trim().toLowerCase(),
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
    });
    const actor = auth.currentUser;
    if (actor) {
      await logAuditAction({
        actorUid: actor.uid,
        actorEmail: actor.email || '',
        action: 'GRANT_ADMIN_ROLE',
        entityType: 'admins',
        entityId: cleanUid,
        reason: `Granted ADMIN role to ${data.email.trim().toLowerCase()}`,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `admins/${cleanUid}`);
  }
}

export async function updateAdminStatus(
  uid: string,
  status: 'ACTIVE' | 'INACTIVE',
): Promise<void> {
  try {
    await updateDoc(doc(db, 'admins', uid), { status });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `admins/${uid}`);
  }
}

export async function removeAdminRole(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'admins', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `admins/${uid}`);
  }
}

export async function getSecurityConfig(): Promise<SystemSecurityConfig | null> {
  try {
    const snap = await getDoc(doc(db, 'system_config', 'security'));
    if (!snap.exists()) return null;
    return snap.data() as SystemSecurityConfig;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'system_config/security');
  }
}

export async function saveSecurityConfig(
  cfg: Omit<SystemSecurityConfig, 'updatedAt'>,
): Promise<void> {
  try {
    await setDoc(doc(db, 'system_config', 'security'), {
      faceSimilarityThreshold: Number(cfg.faceSimilarityThreshold),
      minTemporalVariance: Number(cfg.minTemporalVariance),
      minDepthParallax: Number(cfg.minDepthParallax),
      minQualityScore: Number(cfg.minQualityScore),
      ...(cfg.updatedBy ? { updatedBy: cfg.updatedBy } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'system_config/security');
  }
}

export async function listDepartments(): Promise<Department[]> {
  try {
    const snap = await getDocs(query(collection(db, 'departments'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Department, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'departments');
  }
}

export async function createDepartment(data: {
  departmentName: string;
  departmentCode: string;
}): Promise<string> {
  const cleanCode = data.departmentCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const cleanName = data.departmentName.trim();
  if (cleanCode.length < 2 || cleanCode.length > 16) {
    throw new Error('Department code must be 2–16 alphanumeric characters (e.g. CSE).');
  }
  if (cleanName.length < 2) {
    throw new Error('Department name must be at least 2 characters.');
  }
  const id = makeSafeId('dept', cleanCode);
  const existing = await getDoc(doc(db, 'departments', id)).catch(() => null);
  if (existing?.exists()) {
    throw new Error(`Department ${cleanCode} already exists.`);
  }
  try {
    await setDoc(doc(db, 'departments', id), {
      departmentName: cleanName,
      departmentCode: cleanCode,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `departments/${id}`);
  }
}

export async function deleteDepartment(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'departments', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `departments/${id}`);
  }
}

export async function listClasses(): Promise<ClassSection[]> {
  try {
    const snap = await getDocs(query(collection(db, 'classes'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClassSection, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'classes');
  }
}

export async function createClassSection(data: {
  departmentId: string;
  year: number;
  semester: number;
  section: string;
}): Promise<string> {
  const cleanSec = data.section.trim().toUpperCase();
  if (!data.departmentId) {
    throw new Error('Select a department before creating a class section.');
  }
  if (!cleanSec) {
    throw new Error('Section label is required (e.g. A).');
  }
  const id = makeSafeId(
    'cls',
    `${data.departmentId}_y${data.year}_s${data.semester}_${cleanSec}`,
  );
  const existing = await getDoc(doc(db, 'classes', id)).catch(() => null);
  if (existing?.exists()) {
    throw new Error(`Class Year ${data.year} Sem ${data.semester} Sec ${cleanSec} already exists.`);
  }
  try {
    await setDoc(doc(db, 'classes', id), {
      departmentId: data.departmentId,
      year: Number(data.year),
      semester: Number(data.semester),
      section: cleanSec,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `classes/${id}`);
  }
}

export async function deleteClassSection(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'classes', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `classes/${id}`);
  }
}

export async function listClassrooms(): Promise<Classroom[]> {
  try {
    const snap = await getDocs(query(collection(db, 'classrooms'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Classroom, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'classrooms');
  }
}

export async function createClassroom(data: {
  roomName: string;
  floor: string;
  departmentId?: string;
  dimensions?: string;
  beaconId?: string;
  beaconConfigStatus?: 'PENDING_HARDWARE' | 'CONFIGURED' | 'UNCONFIGURED';
  beaconUuid: string;
  major: number;
  minor: number;
  rssiThreshold: number;
  status?: 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
}): Promise<string> {
  const cleanRoom = data.roomName.trim().toUpperCase();
  const id = makeSafeId('room', cleanRoom);
  const existing = await getDoc(doc(db, 'classrooms', id)).catch(() => null);
  if (existing?.exists()) {
    throw new Error(`Classroom ${cleanRoom} already exists. Click Edit to modify it.`);
  }
  try {
    await setDoc(doc(db, 'classrooms', id), {
      roomName: cleanRoom,
      floor: data.floor.trim(),
      ...(data.departmentId ? { departmentId: data.departmentId } : {}),
      ...(data.dimensions?.trim() ? { dimensions: data.dimensions.trim() } : {}),
      beaconId: data.beaconId?.trim() || `BCN-${cleanRoom}`,
      beaconConfigStatus: data.beaconConfigStatus || 'PENDING_HARDWARE',
      beaconUuid: data.beaconUuid.trim(),
      major: Number(data.major),
      minor: Number(data.minor),
      rssiThreshold: Number(data.rssiThreshold),
      status: data.status || 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `classrooms/${id}`);
  }
}

export async function updateClassroomBeacon(
  id: string,
  data: Partial<Omit<Classroom, 'id' | 'createdAt'>>,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'classrooms', id), {
      ...data,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `classrooms/${id}`);
  }
}

export async function deleteClassroom(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'classrooms', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `classrooms/${id}`);
  }
}

export async function listFaculty(): Promise<FacultyMember[]> {
  try {
    const snap = await getDocs(query(collection(db, 'faculty'), limit(100)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<FacultyMember, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'faculty');
  }
}

export async function createFacultyMember(data: {
  fullName: string;
  email: string;
  departmentId: string;
  facultyCode?: string;
  passwordHash?: string;
  uid?: string;
}): Promise<string> {
  const cleanCode = data.facultyCode?.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || '';
  if (cleanCode && !/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
    throw new Error('Faculty ID must be 3–32 uppercase letters, numbers, hyphens, or underscores.');
  }
  const cleanName = data.fullName.trim();
  const cleanEmail = data.email.trim().toLowerCase();
  if (cleanName.length < 2) {
    throw new Error('Faculty full name must be at least 2 characters.');
  }
  if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid faculty email address.');
  }
  const id = cleanCode ? makeSafeId('fac', cleanCode) : makeSafeId('fac');
  if (cleanCode) {
    const existing = await getDoc(doc(db, 'faculty', id)).catch(() => null);
    if (existing?.exists()) {
      throw new Error(`Faculty ID ${cleanCode} already exists.`);
    }
  }
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'faculty', id), {
      uid: data.uid?.trim() || '',
      ...(cleanCode ? { facultyCode: cleanCode } : {}),
      fullName: cleanName,
      departmentId: data.departmentId,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'faculty', id, 'private', 'contact'), {
      email: cleanEmail,
      ...(data.passwordHash ? { passwordHash: data.passwordHash } : {}),
      updatedAt: serverTimestamp(),
    });
    if (data.uid?.trim()) {
      batch.set(doc(db, 'faculty_by_uid', data.uid.trim()), {
        entityId: id,
        departmentId: data.departmentId,
        uid: data.uid.trim(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `faculty/${id}`);
  }
}

export async function registerFacultyAccount(data: {
  uid: string;
  facultyCode: string;
  fullName: string;
  email: string;
  departmentId: string;
  passwordHash: string;
}): Promise<string> {
  const cleanCode = data.facultyCode.trim().toUpperCase();
  const cleanName = data.fullName.trim();
  const cleanEmail = data.email.trim().toLowerCase();
  const cleanUid = data.uid.trim();

  if (!/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
    throw new Error('Unique Faculty ID must be 3–32 uppercase letters, numbers, hyphens, or underscores.');
  }
  if (cleanName.length < 2) {
    throw new Error('Full name must be at least 2 characters.');
  }
  if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid institutional email address.');
  }
  if (!data.departmentId) {
    throw new Error('Select a department.');
  }
  if (!cleanUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    throw new Error('Verified sign-in is required before registering.');
  }

  const id = `fac_${cleanCode}`;
  const existing = await getDoc(doc(db, 'faculty', id)).catch(() => null);
  if (existing?.exists()) {
    throw new Error(
      `Faculty ID ${cleanCode} is already registered. Switch to the Faculty Login tab to sign in.`,
    );
  }

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'faculty', id), {
      uid: cleanUid,
      facultyCode: cleanCode,
      fullName: cleanName,
      departmentId: data.departmentId,
      status: 'ACTIVE',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'faculty', id, 'private', 'contact'), {
      email: cleanEmail,
      passwordHash: data.passwordHash,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'faculty_by_uid', cleanUid), {
      entityId: id,
      departmentId: data.departmentId,
      uid: cleanUid,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `faculty/${id}`);
  }
}

export async function getFacultyByCode(facultyCode: string): Promise<FacultyMember | null> {
  const cleanCode = facultyCode.trim().toUpperCase();
  if (!cleanCode) return null;
  const directId = `fac_${cleanCode}`;
  try {
    const directSnap = await getDoc(doc(db, 'faculty', directId));
    if (directSnap.exists()) {
      return { id: directSnap.id, ...(directSnap.data() as Omit<FacultyMember, 'id'>) };
    }
    const qSnap = await getDocs(
      query(collection(db, 'faculty'), where('facultyCode', '==', cleanCode), limit(1)),
    );
    if (!qSnap.empty) {
      const d = qSnap.docs[0];
      return { id: d.id, ...(d.data() as Omit<FacultyMember, 'id'>) };
    }
    return null;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `faculty/${directId}`);
  }
}

export async function getFacultyById(facultyId: string): Promise<FacultyMember | null> {
  if (!facultyId) return null;
  try {
    const snap = await getDoc(doc(db, 'faculty', facultyId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<FacultyMember, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `faculty/${facultyId}`);
  }
}

export async function getFacultyPrivateContact(
  facultyId: string,
): Promise<{ email: string; passwordHash?: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'faculty', facultyId, 'private', 'contact'));
    if (!snap.exists()) return null;
    return snap.data() as { email: string; passwordHash?: string };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `faculty/${facultyId}/private/contact`);
  }
}

export async function updateFacultyByAdmin(
  facultyId: string,
  data: {
    fullName: string;
    facultyCode?: string;
    departmentId: string;
    uid?: string;
    email?: string;
    passwordHash?: string;
  },
): Promise<void> {
  const cleanCode = data.facultyCode?.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '') || '';
  if (cleanCode && !/^[A-Z0-9_-]{3,32}$/.test(cleanCode)) {
    throw new Error('Faculty ID must be 3–32 uppercase alphanumeric characters.');
  }
  const cleanUid = data.uid?.trim() || '';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'faculty', facultyId), {
      fullName: data.fullName.trim(),
      ...(cleanCode ? { facultyCode: cleanCode } : {}),
      departmentId: data.departmentId,
      uid: cleanUid,
      updatedAt: serverTimestamp(),
    });
    if (data.email || data.passwordHash) {
      const existingContact = await getDoc(doc(db, 'faculty', facultyId, 'private', 'contact')).catch(
        () => null,
      );
      const prev = existingContact?.exists()
        ? (existingContact.data() as { email?: string; passwordHash?: string })
        : {};
      const nextEmail = data.email?.trim().toLowerCase() || prev.email || '';
      if (nextEmail) {
        batch.set(doc(db, 'faculty', facultyId, 'private', 'contact'), {
          email: nextEmail,
          ...(data.passwordHash
            ? { passwordHash: data.passwordHash }
            : prev.passwordHash
              ? { passwordHash: prev.passwordHash }
              : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }
    if (cleanUid) {
      batch.set(doc(db, 'faculty_by_uid', cleanUid), {
        entityId: facultyId,
        departmentId: data.departmentId,
        uid: cleanUid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `faculty/${facultyId}`);
  }
}

export async function linkFacultyUid(facultyId: string, uid: string, departmentId: string) {
  const cleanUid = uid.trim();
  if (!cleanUid || !/^[a-zA-Z0-9_-]+$/.test(cleanUid)) {
    throw new Error('Provide a valid Firebase Auth UID (alphanumeric, _ or -).');
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'faculty', facultyId), {
      uid: cleanUid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'faculty_by_uid', cleanUid), {
      entityId: facultyId,
      departmentId,
      uid: cleanUid,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `faculty/${facultyId}`);
  }
}

export async function deleteFacultyMember(facultyId: string, uid?: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'faculty', facultyId));
    batch.delete(doc(db, 'faculty', facultyId, 'private', 'contact'));
    if (uid?.trim()) {
      batch.delete(doc(db, 'faculty_by_uid', uid.trim()));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `faculty/${facultyId}`);
  }
}

export async function listStudents(classId?: string): Promise<StudentRecord[]> {
  try {
    const q = classId
      ? query(collection(db, 'students'), where('classId', '==', classId), limit(200))
      : query(collection(db, 'students'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudentRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'students');
  }
}

export async function registerStudentRecord(data: {
  uid: string;
  usn: string;
  fullName: string;
  email: string;
  phone: string;
  departmentId: string;
  classId: string;
  passwordHash?: string;
}): Promise<string> {
  const cleanUsn = data.usn.trim().toUpperCase();
  const cleanName = data.fullName.trim();
  const cleanEmail = data.email.trim().toLowerCase();
  const cleanPhone = data.phone.trim();
  const cleanUid = data.uid.trim();

  if (!/^[A-Z0-9_-]{3,32}$/.test(cleanUsn)) {
    throw new Error('USN must be 3–32 uppercase letters, numbers, hyphens, or underscores (no spaces).');
  }
  if (cleanName.length < 2) {
    throw new Error('Student full name must be at least 2 characters.');
  }
  if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid student email address.');
  }
  if (cleanPhone.length < 7 || cleanPhone.length > 24) {
    throw new Error('Phone number must be between 7 and 24 characters.');
  }
  if (!data.departmentId || !data.classId) {
    throw new Error('Select both a Department and a Class/Section.');
  }
  if (cleanUid && !/^[a-zA-Z0-9_-]{1,128}$/.test(cleanUid)) {
    throw new Error('Invalid Firebase Auth UID format.');
  }

  const id = makeSafeId('stu', cleanUsn);

  try {
    let existingSnap = null;
    try {
      existingSnap = await getDoc(doc(db, 'students', id));
    } catch (readErr) {
      const msg = readErr instanceof Error ? readErr.message : '';
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        throw new Error(
          `USN ${cleanUsn} is already registered to another institutional Google account. Sign in with that account or contact your Administrator.`,
        );
      }
      throw readErr;
    }

    if (existingSnap.exists()) {
      throw new Error(
        `USN ${cleanUsn} is already registered. Switch to the Sign In tab to sign in with your USN and password.`,
      );
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'students', id), {
      uid: cleanUid,
      usn: cleanUsn,
      fullName: cleanName,
      departmentId: data.departmentId,
      classId: data.classId,
      status: 'ACTIVE',
      enrollmentStatus: 'NOT_ENROLLED',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'students', id, 'private', 'contact'), {
      email: cleanEmail,
      phone: cleanPhone,
      ...(data.passwordHash ? { passwordHash: data.passwordHash } : {}),
      updatedAt: serverTimestamp(),
    });

    if (cleanUid) {
      batch.set(doc(db, 'students_by_uid', cleanUid), {
        entityId: id,
        classId: data.classId,
        departmentId: data.departmentId,
        uid: cleanUid,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return id;
  } catch (error) {
    if (error instanceof Error && error.message.includes('already registered')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.CREATE, `students/${id}`);
  }
}

export async function deleteStudentRecord(studentId: string, uid?: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'students', studentId));
    batch.delete(doc(db, 'students', studentId, 'private', 'contact'));
    batch.delete(doc(db, 'face_embeddings', studentId));
    if (uid?.trim()) {
      batch.delete(doc(db, 'students_by_uid', uid.trim()));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `students/${studentId}`);
  }
}

export async function updateStudentByAdmin(
  studentId: string,
  data: {
    fullName: string;
    departmentId: string;
    classId: string;
    uid?: string;
  },
): Promise<void> {
  const cleanUid = data.uid?.trim() || '';
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'students', studentId), {
      fullName: data.fullName.trim(),
      departmentId: data.departmentId,
      classId: data.classId,
      uid: cleanUid,
      updatedAt: serverTimestamp(),
    });
    if (cleanUid) {
      batch.set(doc(db, 'students_by_uid', cleanUid), {
        entityId: studentId,
        classId: data.classId,
        departmentId: data.departmentId,
        uid: cleanUid,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${studentId}`);
  }
}

export async function toggleStudentStatus(
  studentId: string,
  status: 'ACTIVE' | 'INACTIVE',
): Promise<void> {
  try {
    await updateDoc(doc(db, 'students', studentId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${studentId}`);
  }
}

export async function getStudentByUsn(usn: string): Promise<StudentRecord | null> {
  const cleanUsn = usn.trim().toUpperCase();
  if (!cleanUsn) return null;
  const directId = makeSafeId('stu', cleanUsn);
  try {
    const directSnap = await getDoc(doc(db, 'students', directId));
    if (directSnap.exists()) {
      return { id: directSnap.id, ...(directSnap.data() as Omit<StudentRecord, 'id'>) };
    }
    return null;
  } catch (error) {
    const msg = error instanceof Error ? error.message : '';
    if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
      throw new Error(
        `USN ${cleanUsn} is linked to a different Google account. Sign in with the Google account registered for ${cleanUsn}, or ask Admin to update your UID.`,
      );
    }
    handleFirestoreError(error, OperationType.GET, `students/${directId}`);
  }
}

export async function getStudentById(studentId: string): Promise<StudentRecord | null> {
  if (!studentId) return null;
  try {
    const snap = await getDoc(doc(db, 'students', studentId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<StudentRecord, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `students/${studentId}`);
  }
}

export async function getStudentPrivateContact(
  studentId: string,
): Promise<{ email: string; phone: string; passwordHash?: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'students', studentId, 'private', 'contact'));
    if (!snap.exists()) return null;
    const d = snap.data() as { email: string; phone: string; passwordHash?: string };
    return {
      email: d.email,
      phone: d.phone,
      ...(d.passwordHash ? { passwordHash: d.passwordHash } : {}),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `students/${studentId}/private/contact`);
  }
}

export async function setStudentPassword(
  studentId: string,
  passwordHash: string,
): Promise<void> {
  try {
    const contactRef = doc(db, 'students', studentId, 'private', 'contact');
    const snap = await getDoc(contactRef).catch(() => null);
    if (!snap?.exists()) {
      throw new Error('Student contact profile not found. Contact Admin.');
    }
    const prev = snap.data() as { email: string; phone: string };
    await setDoc(contactRef, {
      email: prev.email,
      phone: prev.phone,
      passwordHash,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${studentId}/private/contact`);
  }
}

export async function updateStudentSelfProfile(
  studentId: string,
  data: {
    fullName: string;
    email: string;
    phone: string;
  },
): Promise<void> {
  const cleanName = data.fullName.trim();
  const cleanEmail = data.email.trim().toLowerCase();
  const cleanPhone = data.phone.trim();
  if (cleanName.length < 2) {
    throw new Error('Full name must be at least 2 characters.');
  }
  if (cleanEmail.length < 3 || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address.');
  }
  if (cleanPhone.length < 7 || cleanPhone.length > 24) {
    throw new Error('Phone number must be between 7 and 24 characters.');
  }
  try {
    const contactRef = doc(db, 'students', studentId, 'private', 'contact');
    const existingContact = await getDoc(contactRef).catch(() => null);
    const existingHash = existingContact?.exists()
      ? (existingContact.data() as { passwordHash?: string }).passwordHash
      : undefined;

    const batch = writeBatch(db);
    batch.update(doc(db, 'students', studentId), {
      fullName: cleanName,
      updatedAt: serverTimestamp(),
    });
    batch.set(contactRef, {
      email: cleanEmail,
      phone: cleanPhone,
      ...(existingHash ? { passwordHash: existingHash } : {}),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `students/${studentId}`);
  }
}

export async function toggleFacultyStatus(
  facultyId: string,
  status: 'ACTIVE' | 'INACTIVE',
): Promise<void> {
  try {
    await updateDoc(doc(db, 'faculty', facultyId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `faculty/${facultyId}`);
  }
}

export async function listSubjects(): Promise<SubjectRecord[]> {
  try {
    const snap = await getDocs(query(collection(db, 'subjects'), limit(150)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<SubjectRecord, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'subjects');
  }
}

export async function createSubject(data: {
  subjectName: string;
  subjectCode: string;
  facultyId: string;
  classId: string;
}): Promise<string> {
  const cleanName = data.subjectName.trim();
  const cleanCode = data.subjectCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleanName.length < 2) {
    throw new Error('Subject name must be at least 2 characters.');
  }
  if (cleanCode.length < 2 || cleanCode.length > 24) {
    throw new Error('Subject code must be 2–24 alphanumeric characters (e.g., CS501).');
  }
  if (!data.facultyId) {
    throw new Error('Assign a faculty member before creating a subject.');
  }
  if (!data.classId) {
    throw new Error('Assign a class section before creating a subject.');
  }
  const id = makeSafeId('sub', `${cleanCode}_${data.classId}`);
  const existing = await getDoc(doc(db, 'subjects', id)).catch(() => null);
  if (existing?.exists()) {
    throw new Error(
      `Subject ${cleanCode} already exists for this class section. Click Edit on the subject list to modify it.`,
    );
  }
  try {
    await setDoc(doc(db, 'subjects', id), {
      subjectName: cleanName,
      subjectCode: cleanCode,
      facultyId: data.facultyId,
      classId: data.classId,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `subjects/${id}`);
  }
}

export async function updateSubject(
  id: string,
  data: {
    subjectName: string;
    subjectCode: string;
    facultyId: string;
    classId: string;
  },
): Promise<void> {
  const cleanName = data.subjectName.trim();
  const cleanCode = data.subjectCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (cleanName.length < 2) {
    throw new Error('Subject name must be at least 2 characters.');
  }
  if (cleanCode.length < 2 || cleanCode.length > 24) {
    throw new Error('Subject code must be 2–24 alphanumeric characters.');
  }
  try {
    await updateDoc(doc(db, 'subjects', id), {
      subjectName: cleanName,
      subjectCode: cleanCode,
      facultyId: data.facultyId,
      classId: data.classId,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `subjects/${id}`);
  }
}

export async function deleteSubject(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'subjects', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `subjects/${id}`);
  }
}

export async function listTimetable(): Promise<TimetableSlot[]> {
  try {
    const snap = await getDocs(query(collection(db, 'timetable'), limit(200)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<TimetableSlot, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'timetable');
  }
}

export async function createTimetableSlot(data: {
  subjectId: string;
  classroomId: string;
  facultyId: string;
  classId: string;
  dayOfWeek: number;
  startTime: string;
  endTime: string;
}): Promise<string> {
  if (!data.subjectId) throw new Error('Select a subject first.');
  if (!data.classroomId) throw new Error('Select a classroom first.');
  if (!data.facultyId || !data.classId) {
    throw new Error('Selected subject is missing faculty or class section assignment.');
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.endTime)) {
    throw new Error('Start and End times must use valid HH:MM format.');
  }
  if (data.endTime <= data.startTime) {
    throw new Error('Period end time must be later than start time.');
  }
  const id = makeSafeId('tt');
  try {
    await setDoc(doc(db, 'timetable', id), {
      subjectId: data.subjectId,
      classroomId: data.classroomId,
      facultyId: data.facultyId,
      classId: data.classId,
      dayOfWeek: Number(data.dayOfWeek),
      startTime: data.startTime,
      endTime: data.endTime,
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `timetable/${id}`);
  }
}

export async function updateTimetableSlot(
  id: string,
  data: {
    subjectId: string;
    classroomId: string;
    facultyId: string;
    classId: string;
    dayOfWeek: number;
    startTime: string;
    endTime: string;
  },
): Promise<void> {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.startTime) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(data.endTime)) {
    throw new Error('Start and End times must use valid HH:MM format.');
  }
  if (data.endTime <= data.startTime) {
    throw new Error('Period end time must be later than start time.');
  }
  try {
    await updateDoc(doc(db, 'timetable', id), {
      subjectId: data.subjectId,
      classroomId: data.classroomId,
      facultyId: data.facultyId,
      classId: data.classId,
      dayOfWeek: Number(data.dayOfWeek),
      startTime: data.startTime,
      endTime: data.endTime,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `timetable/${id}`);
  }
}

export async function deleteTimetableSlot(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'timetable', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `timetable/${id}`);
  }
}

export async function saveEncryptedFaceEmbedding(data: {
  studentId: string;
  uid: string;
  encryptedEmbedding: string;
  iv: string;
  authTag: string;
  modelVersion: string;
  sampleCount: number;
}): Promise<void> {
  try {
    const ref = doc(db, 'face_embeddings', data.studentId);
    const existing = await getDoc(ref).catch(() => null);
    const batch = writeBatch(db);

    if (existing?.exists()) {
      batch.update(ref, {
        encryptedEmbedding: data.encryptedEmbedding,
        iv: data.iv,
        authTag: data.authTag,
        modelVersion: data.modelVersion,
        sampleCount: data.sampleCount,
        consentAccepted: true,
        consentTimestamp: serverTimestamp(),
        enrollmentStatus: 'ENROLLED',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(ref, {
        studentId: data.studentId,
        uid: data.uid,
        encryptedEmbedding: data.encryptedEmbedding,
        iv: data.iv,
        authTag: data.authTag,
        modelVersion: data.modelVersion,
        sampleCount: data.sampleCount,
        consentAccepted: true,
        consentTimestamp: serverTimestamp(),
        enrollmentStatus: 'ENROLLED',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(doc(db, 'students', data.studentId), {
      enrollmentStatus: 'ENROLLED',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `face_embeddings/${data.studentId}`);
  }
}

export async function getStudentFaceEmbedding(
  studentId: string,
): Promise<FaceEmbeddingDoc | null> {
  try {
    const snap = await getDoc(doc(db, 'face_embeddings', studentId));
    if (!snap.exists()) return null;
    return { id: snap.id, ...(snap.data() as Omit<FaceEmbeddingDoc, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `face_embeddings/${studentId}`);
  }
}

/**
 * Returns only non-sensitive biometric enrollment metadata (never raw vectors/ciphertexts).
 */
export async function listFaceEmbeddingsMetadata(): Promise<FaceEmbeddingMetadata[]> {
  try {
    const snap = await getDocs(query(collection(db, 'face_embeddings'), limit(200)));
    return snap.docs.map((d) => {
      const raw = d.data() as FaceEmbeddingDoc;
      return {
        id: d.id,
        studentId: raw.studentId,
        uid: raw.uid,
        modelVersion: raw.modelVersion,
        sampleCount: raw.sampleCount,
        consentAccepted: raw.consentAccepted,
        consentTimestamp: raw.consentTimestamp,
        enrollmentStatus: raw.enrollmentStatus,
        updatedAt: raw.updatedAt,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'face_embeddings');
  }
}

export async function deleteStudentFaceEmbedding(studentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'face_embeddings', studentId));
    await updateDoc(doc(db, 'students', studentId), {
      enrollmentStatus: 'REVOKED',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `face_embeddings/${studentId}`);
  }
}

export async function listAttendanceSessions(): Promise<AttendanceSession[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'attendance_sessions'), limit(150)),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AttendanceSession, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance_sessions');
  }
}

export async function createAttendanceSession(data: {
  timetableId?: string;
  subjectId: string;
  classroomId: string;
  facultyId: string;
  classId: string;
  sessionDate: string;
  startTime: string;
  endTime: string;
  status: 'OPEN' | 'CLOSED' | 'CANCELLED';
}): Promise<string> {
  const id = makeSafeId('ses');
  try {
    await setDoc(doc(db, 'attendance_sessions', id), {
      ...(data.timetableId ? { timetableId: data.timetableId } : {}),
      subjectId: data.subjectId,
      classroomId: data.classroomId,
      facultyId: data.facultyId,
      classId: data.classId,
      sessionDate: data.sessionDate,
      startTime: data.startTime,
      endTime: data.endTime,
      status: data.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `attendance_sessions/${id}`);
  }
}

export async function updateAttendanceSessionStatus(
  sessionId: string,
  status: 'OPEN' | 'CLOSED' | 'CANCELLED',
): Promise<void> {
  try {
    await updateDoc(doc(db, 'attendance_sessions', sessionId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `attendance_sessions/${sessionId}`);
  }
}

export async function deleteAttendanceSession(sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'attendance_sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `attendance_sessions/${sessionId}`);
  }
}

export async function markVerifiedAttendanceRecord(data: {
  studentId: string;
  uid: string;
  sessionId: string;
  classId: string;
  subjectId: string;
  verificationReceipt: string;
}): Promise<string> {
  const recordId = `${data.sessionId}_${data.studentId}`;
  try {
    await setDoc(doc(db, 'attendance_records', recordId), {
      studentId: data.studentId,
      uid: data.uid,
      sessionId: data.sessionId,
      classId: data.classId,
      subjectId: data.subjectId,
      status: 'PRESENT',
      verificationStatus: 'VERIFIED',
      verificationReceipt: data.verificationReceipt,
      markedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return recordId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `attendance_records/${recordId}`);
  }
}

export async function manualCorrectAttendance(data: {
  studentId: string;
  studentUid: string;
  sessionId: string;
  classId: string;
  subjectId: string;
  status: 'PRESENT' | 'ABSENT' | 'EXCUSED';
  reason: string;
}): Promise<void> {
  const actorUid = auth.currentUser?.uid || 'unknown';
  const actorEmail = auth.currentUser?.email || '';
  const recordId = `${data.sessionId}_${data.studentId}`;
  try {
    const ref = doc(db, 'attendance_records', recordId);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        status: data.status,
        verificationStatus: 'MANUAL_OVERRIDE',
        correctionReason: data.reason.trim(),
        correctedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        studentId: data.studentId,
        uid: data.studentUid || actorUid,
        sessionId: data.sessionId,
        classId: data.classId,
        subjectId: data.subjectId,
        status: data.status,
        verificationStatus: 'MANUAL_OVERRIDE',
        correctionReason: data.reason.trim(),
        correctedBy: actorUid,
        markedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await logAuditAction({
      actorUid,
      actorEmail,
      action: `MANUAL_ATTENDANCE_${data.status}`,
      entityType: 'attendance_record',
      entityId: recordId,
      reason: data.reason.trim(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `attendance_records/${recordId}`);
  }
}

export async function listStudentAttendanceRecords(
  uid: string,
): Promise<AttendanceRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'attendance_records'), where('uid', '==', uid), limit(200)),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AttendanceRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance_records');
  }
}

export async function listStudentAttendanceRecordsByStudent(
  studentId: string,
): Promise<AttendanceRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'attendance_records'), where('studentId', '==', studentId), limit(200)),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AttendanceRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance_records');
  }
}

export async function listSessionAttendanceRecords(
  sessionId: string,
): Promise<AttendanceRecord[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'attendance_records'),
        where('sessionId', '==', sessionId),
        limit(200),
      ),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AttendanceRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance_records');
  }
}

export async function listAllAttendanceRecords(): Promise<AttendanceRecord[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'attendance_records'), limit(300)),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AttendanceRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'attendance_records');
  }
}

export async function createVerificationLog(data: {
  studentId: string;
  uid: string;
  sessionId: string;
  beaconStatus: 'PASSED' | 'FAILED' | 'SIMULATED_PASSED' | 'PENDING';
  livenessStatus: 'PASSED' | 'FAILED' | 'PENDING';
  faceMatchStatus: 'PASSED' | 'FAILED' | 'PENDING';
  similarityScore?: number;
  failureReason?: string;
}): Promise<string> {
  const id = makeSafeId('vlog');
  try {
    await setDoc(doc(db, 'verification_logs', id), {
      studentId: data.studentId,
      uid: data.uid,
      sessionId: data.sessionId,
      beaconStatus: data.beaconStatus,
      livenessStatus: data.livenessStatus,
      faceMatchStatus: data.faceMatchStatus,
      ...(typeof data.similarityScore === 'number'
        ? { similarityScore: data.similarityScore }
        : {}),
      ...(data.failureReason ? { failureReason: data.failureReason.slice(0, 390) } : {}),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `verification_logs/${id}`);
  }
}

export async function listVerificationLogs(uid?: string): Promise<VerificationLog[]> {
  try {
    const q = uid
      ? query(
          collection(db, 'verification_logs'),
          where('uid', '==', uid),
          limit(100),
        )
      : query(
          collection(db, 'verification_logs'),
          orderBy('createdAt', 'desc'),
          limit(150),
        );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<VerificationLog, 'id'>),
    }));
    if (uid) {
      items.sort((a, b) => {
        const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
        return bSec - aSec;
      });
    }
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'verification_logs');
  }
}

export async function listVerificationLogsByStudent(
  studentId: string,
): Promise<VerificationLog[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'verification_logs'), where('studentId', '==', studentId), limit(100)),
    );
    const items = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<VerificationLog, 'id'>),
    }));
    items.sort((a, b) => {
      const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
      return bSec - aSec;
    });
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'verification_logs');
  }
}

export async function logAuditAction(data: {
  actorUid: string;
  actorEmail?: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
}): Promise<void> {
  const id = makeSafeId('aud');
  try {
    await setDoc(doc(db, 'audit_logs', id), {
      actorUid: data.actorUid,
      ...(data.actorEmail ? { actorEmail: data.actorEmail } : {}),
      action: data.action,
      entityType: data.entityType,
      entityId: data.entityId,
      reason: data.reason,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `audit_logs/${id}`);
  }
}

export async function listAuditLogs(): Promise<AuditLog[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'audit_logs'), orderBy('createdAt', 'desc'), limit(150)),
    );
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLog, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'audit_logs');
  }
}

/**
 * Idempotent admin-only setup action to populate starter campus rooms, department, class, faculty, and subjects.
 * Checks existing docs first so repeated clicks never violate createdAt immutability rules.
 */
export async function initializeCampusCatalog(
  adminUid: string,
  adminEmail: string,
): Promise<{ createdCount: number; existingCount: number }> {
  try {
    const deptId = 'dept_CSE';
    const classId = 'cls_CSE_3_5_A';
    const facId = 'fac_anita_rao';
    const rooms = [
      { id: 'room_G101', roomName: 'G101', floor: 'Ground Floor', major: 1, minor: 101 },
      { id: 'room_G102', roomName: 'G102', floor: 'Ground Floor', major: 1, minor: 102 },
      { id: 'room_F101', roomName: 'F101', floor: 'First Floor', major: 2, minor: 101 },
      { id: 'room_F102', roomName: 'F102', floor: 'First Floor', major: 2, minor: 102 },
    ];

    const [
      deptSnap,
      clsSnap,
      facSnap,
      facPrivSnap,
      facMapSnap,
      subJavaSnap,
      subOsSnap,
      ttJavaSnap,
      ttOsSnap,
      ...roomSnaps
    ] = await Promise.all([
      getDoc(doc(db, 'departments', deptId)),
      getDoc(doc(db, 'classes', classId)),
      getDoc(doc(db, 'faculty', facId)),
      getDoc(doc(db, 'faculty', facId, 'private', 'contact')),
      getDoc(doc(db, 'faculty_by_uid', adminUid)),
      getDoc(doc(db, 'subjects', 'sub_JAVA')),
      getDoc(doc(db, 'subjects', 'sub_OS')),
      getDoc(doc(db, 'timetable', 'tt_JAVA_MON')),
      getDoc(doc(db, 'timetable', 'tt_OS_TUE')),
      ...rooms.map((r) => getDoc(doc(db, 'classrooms', r.id))),
    ]);

    const batch = writeBatch(db);
    let createdCount = 0;
    let existingCount = 0;

    if (!deptSnap.exists()) {
      batch.set(doc(db, 'departments', deptId), {
        departmentName: 'Computer Science & Engineering',
        departmentCode: 'CSE',
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (!clsSnap.exists()) {
      batch.set(doc(db, 'classes', classId), {
        departmentId: deptId,
        year: 3,
        semester: 5,
        section: 'A',
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    rooms.forEach((r, idx) => {
      if (!roomSnaps[idx].exists()) {
        batch.set(doc(db, 'classrooms', r.id), {
          roomName: r.roomName,
          floor: r.floor,
          departmentId: deptId,
          dimensions: '36ft × 28ft (1,008 sq ft)',
          beaconId: `BCN-${r.roomName}`,
          beaconConfigStatus: 'PENDING_HARDWARE',
          beaconUuid: 'f7826da6-4fa2-4e98-8024-bc5b71e0893e',
          major: r.major,
          minor: r.minor,
          rssiThreshold: -78,
          status: 'ACTIVE',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        createdCount += 1;
      } else {
        existingCount += 1;
      }
    });

    if (!facSnap.exists()) {
      batch.set(doc(db, 'faculty', facId), {
        uid: adminUid,
        facultyCode: 'FAC001',
        fullName: 'Dr. Anita Rao',
        departmentId: deptId,
        status: 'ACTIVE',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (!facPrivSnap.exists()) {
      batch.set(doc(db, 'faculty', facId, 'private', 'contact'), {
        email: adminEmail || 'anita.rao@vericampus.edu',
        updatedAt: serverTimestamp(),
      });
    }

    if (!facMapSnap.exists()) {
      batch.set(doc(db, 'faculty_by_uid', adminUid), {
        entityId: facId,
        departmentId: deptId,
        uid: adminUid,
        updatedAt: serverTimestamp(),
      });
    }

    if (!subJavaSnap.exists()) {
      batch.set(doc(db, 'subjects', 'sub_JAVA'), {
        subjectName: 'Java Programming',
        subjectCode: 'CS501',
        facultyId: facId,
        classId,
        createdAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (!subOsSnap.exists()) {
      batch.set(doc(db, 'subjects', 'sub_OS'), {
        subjectName: 'Operating Systems',
        subjectCode: 'CS502',
        facultyId: facId,
        classId,
        createdAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (!ttJavaSnap.exists()) {
      batch.set(doc(db, 'timetable', 'tt_JAVA_MON'), {
        subjectId: 'sub_JAVA',
        classroomId: 'room_F101',
        facultyId: facId,
        classId,
        dayOfWeek: 1,
        startTime: '09:00',
        endTime: '09:50',
        createdAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (!ttOsSnap.exists()) {
      batch.set(doc(db, 'timetable', 'tt_OS_TUE'), {
        subjectId: 'sub_OS',
        classroomId: 'room_F102',
        facultyId: facId,
        classId,
        dayOfWeek: 2,
        startTime: '10:00',
        endTime: '10:50',
        createdAt: serverTimestamp(),
      });
      createdCount += 1;
    } else {
      existingCount += 1;
    }

    if (createdCount > 0) {
      await batch.commit();
    }

    await logAuditAction({
      actorUid: adminUid,
      actorEmail: adminEmail,
      action: 'INITIALIZE_CAMPUS_CATALOG',
      entityType: 'system',
      entityId: 'campus_catalog',
      reason: `Campus catalog sync complete: ${createdCount} items created, ${existingCount} already existed.`,
    });

    return { createdCount, existingCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'campus_catalog');
  }
}
