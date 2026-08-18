import Dexie, { type Table } from 'dexie';

// ============================================================
// Types — Blueprint v1.3 §7
// ============================================================

export type OfflineEntryType =
  | 'attendance'
  | 'hostel_attendance'
  | 'fee_collection'
  | 'student_admit'
  | 'teacher_gate_log'
  | 'expense_entry'
  | 'exam_marks'
  | 'library_issue'
  | 'library_return'
  | 'notice'
  | 'hostel_meal';

export type OfflineStatus = 'pending' | 'syncing' | 'synced' | 'failed';

export interface OfflineQueueItem {
  id?: number;
  madrasahId: string;          // Tenant isolation — বাধ্যতামূলক (v1.3 §13.3)
  type: OfflineEntryType;
  action: 'create' | 'update';
  collectionPath: string;      // e.g. 'student_attendance', 'student_fees'
  docId?: string;              // update হলে
  data: Record<string, unknown>;
  createdAt: number;           // Date.now()
  status: OfflineStatus;
  retryCount: number;
  errorMessage?: string;
  syncedAt?: number;
}

export interface CachedStudent {
  id: string;
  madrasahId: string;
  classId: string;
  data: Record<string, unknown>;
  cachedAt: number;
  expiresAt: number;           // cachedAt + 24h
}

export interface CachedTeacher {
  id: string;
  madrasahId: string;
  data: Record<string, unknown>;
  cachedAt: number;
  expiresAt: number;
}

export interface CachedFeeStructure {
  id: string;
  madrasahId: string;
  data: Record<string, unknown>;
  cachedAt: number;
  expiresAt: number;           // cachedAt + 7 days
}

export interface SyncLogEntry {
  id?: number;
  madrasahId: string;
  syncedCount: number;
  failedCount: number;
  syncedAt: number;
  details: string;
}

// ============================================================
// Dexie Database — "al-ihsan-offline-db"
// ============================================================

class AlIhsanDB extends Dexie {
  offlineQueue!: Table<OfflineQueueItem>;
  cachedStudents!: Table<CachedStudent>;
  cachedTeachers!: Table<CachedTeacher>;
  cachedFeeStructure!: Table<CachedFeeStructure>;
  syncLog!: Table<SyncLogEntry>;

  constructor() {
    super('al-ihsan-offline-db');

    this.version(1).stores({
      // ++id = auto-increment primary key
      offlineQueue:
        '++id, madrasahId, [madrasahId+status], [madrasahId+type], createdAt',
      cachedStudents:
        'id, madrasahId, [madrasahId+classId], expiresAt',
      cachedTeachers:
        'id, madrasahId, expiresAt',
      cachedFeeStructure:
        'id, madrasahId, expiresAt',
      syncLog:
        '++id, madrasahId, syncedAt',
    });
  }
}

export const offlineDb = new AlIhsanDB();

// ============================================================
// Cache helpers
// ============================================================

const ONE_DAY = 24 * 60 * 60 * 1000;
const SEVEN_DAYS = 7 * ONE_DAY;

export async function cacheStudents(
  madrasahId: string,
  classId: string,
  students: Record<string, unknown>[]
) {
  const now = Date.now();
  const rows: CachedStudent[] = students.map((s) => ({
    id: (s.id as string) || (s.studentId as string),
    madrasahId,
    classId,
    data: s,
    cachedAt: now,
    expiresAt: now + ONE_DAY,
  }));
  await offlineDb.cachedStudents.bulkPut(rows);
}

export async function getCachedStudents(
  madrasahId: string,
  classId?: string
): Promise<CachedStudent[]> {
  const now = Date.now();
  const query = classId
    ? offlineDb.cachedStudents.where('[madrasahId+classId]').equals([madrasahId, classId])
    : offlineDb.cachedStudents.where('madrasahId').equals(madrasahId);
  const rows = await query.toArray();
  return rows.filter((r) => r.expiresAt > now);
}

export async function cacheTeachers(
  madrasahId: string,
  teachers: Record<string, unknown>[]
) {
  const now = Date.now();
  const rows: CachedTeacher[] = teachers.map((t) => ({
    id: (t.id as string),
    madrasahId,
    data: t,
    cachedAt: now,
    expiresAt: now + ONE_DAY,
  }));
  await offlineDb.cachedTeachers.bulkPut(rows);
}

export async function cacheFeeStructures(
  madrasahId: string,
  structures: Record<string, unknown>[]
) {
  const now = Date.now();
  const rows: CachedFeeStructure[] = structures.map((fs) => ({
    id: (fs.id as string),
    madrasahId,
    data: fs,
    cachedAt: now,
    expiresAt: now + SEVEN_DAYS,
  }));
  await offlineDb.cachedFeeStructure.bulkPut(rows);
}

export async function clearExpiredCache() {
  const now = Date.now();
  await Promise.all([
    offlineDb.cachedStudents.where('expiresAt').below(now).delete(),
    offlineDb.cachedTeachers.where('expiresAt').below(now).delete(),
    offlineDb.cachedFeeStructure.where('expiresAt').below(now).delete(),
  ]);
}
