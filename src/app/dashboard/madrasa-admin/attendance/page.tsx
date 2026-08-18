'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { collection, getDocs, doc, query, where, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, auth } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { ClipboardList, Save, CheckCircle, WifiOff, Smartphone } from 'lucide-react';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { offlineQueue } from '@/lib/offlineQueue';
import { cacheStudents, getCachedStudents } from '@/lib/db';
import { logAuditEvent } from '@/lib/auditLog';
import { Skeleton } from '@/components/ui/Skeleton';

type AttStatus = 'present' | 'absent' | 'sick' | 'leave';
interface Student { id: string; name: string; nameBangla?: string; classId?: string; rollNo?: string; roomId?: string; }

const STATUS_COLORS: Record<AttStatus, string> = {
  present: 'bg-green-100 text-green-700 border-green-300',
  absent: 'bg-red-100 text-red-700 border-red-300',
  sick: 'bg-yellow-100 text-yellow-700 border-yellow-300',
  leave: 'bg-blue-100 text-blue-700 border-blue-300',
};

export default function AttendancePage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const { effectivelyOnline } = useOnlineStatus(); // v1.3 offline support
  const t = useTranslations('attendance');
  const tc = useTranslations('common');
  const STATUS_LABELS: Record<AttStatus, string> = { present: t('present'), absent: t('absent'), sick: t('sick'), leave: t('leave') };
  const [classes, setClasses] = useState<Array<{ id: string; name: string; nameBangla?: string }>>([]);
  const [students, setStudents] = useState<Student[]>([]);
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [attendance, setAttendance] = useState<Record<string, AttStatus>>({});
  const [existingRecord, setExistingRecord] = useState(false);
  const [previousAttendance, setPreviousAttendance] = useState<Record<string, AttStatus> | null>(null);
  // fetching বুলিয়ান state-এর বদলে loadedKey দিয়ে derive করা হয় — pre-await sync
  // setState এড়াতে (react-hooks/set-state-in-effect)
  const [loadedKey, setLoadedKey] = useState('');
  const fetching = !!selectedClass && loadedKey !== `${selectedClass}:${effectivelyOnline}`;
  const [saving, setSaving] = useState(false);
  const [showEditConfirm, setShowEditConfirm] = useState(false);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal') && !hasRole('teacher')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  useEffect(() => {
    if (!userData?.madrasahId) return;
    if (effectivelyOnline) {
      getDocs(query(collection(db, 'classes'), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active')))
        .then(snap => setClasses(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string }>))
        .catch(console.error);
    }
  }, [userData?.madrasahId, effectivelyOnline]);

  useEffect(() => {
    if (!selectedClass || !userData?.madrasahId) return;
    const mid = userData.madrasahId;
    const key = `${selectedClass}:${effectivelyOnline}`;

    const loadStudents = async () => {
      try {
        if (effectivelyOnline) {
          // Online: Firebase থেকে লোড + cache করা
          const snap = await getDocs(query(collection(db, 'students'), where('madrasahId', '==', mid), where('classId', '==', selectedClass), where('status', '==', 'active')));
          const studs = snap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[];
          setStudents(studs);
          // Cache করা — offline-এর জন্য
          await cacheStudents(mid, selectedClass, studs.map(s => s as unknown as Record<string, unknown>));
          const init: Record<string, AttStatus> = {};
          studs.forEach(s => { init[s.id] = 'present'; });
          setAttendance(init);
        } else {
          // Offline: IndexedDB cache থেকে লোড
          const cached = await getCachedStudents(mid, selectedClass);
          if (cached.length > 0) {
            const studs = cached.map(c => c.data as unknown as Student);
            setStudents(studs);
            const init: Record<string, AttStatus> = {};
            studs.forEach(s => { init[s.id] = 'present'; });
            setAttendance(init);
          } else {
            showToast('error', t('errorOfflineNoCache'));
          }
        }
      } finally {
        setLoadedKey(key);
      }
    };

    loadStudents().catch(e => console.error(e));
  }, [selectedClass, userData?.madrasahId, effectivelyOnline, showToast, t]);

  const [checkedFor, setCheckedFor] = useState('');
  const existingCheckKey = (selectedClass && selectedDate && userData?.madrasahId && students.length > 0 && effectivelyOnline)
    ? `${selectedClass}:${selectedDate}:${students.length}` : '';
  const checkingExisting = !!existingCheckKey && existingCheckKey !== checkedFor;

  const checkExisting = useCallback(async () => {
    if (!selectedClass || !selectedDate || !userData?.madrasahId || students.length === 0 || !effectivelyOnline) return;
    const key = `${selectedClass}:${selectedDate}:${students.length}`;
    try {
      const snap = await getDocs(query(collection(db, 'student_attendance'), where('madrasahId', '==', userData.madrasahId), where('classId', '==', selectedClass), where('date', '==', selectedDate)));
      if (!snap.empty) {
        const existingAttendance = snap.docs[0].data().attendance || {};
        setAttendance(existingAttendance);
        setPreviousAttendance(existingAttendance); // বাগ ফিক্স #৯ — edit audit trail-এর জন্য আগের state সংরক্ষণ
        setExistingRecord(true);
      }
      else { setExistingRecord(false); setPreviousAttendance(null); const init: Record<string, AttStatus> = {}; students.forEach(s => { init[s.id] = 'present'; }); setAttendance(init); }
    } finally {
      setCheckedFor(key);
    }
  }, [selectedClass, selectedDate, userData, students, effectivelyOnline]);

  useEffect(() => { checkExisting().catch(e => console.error(e)); }, [checkExisting]);

  // Summary state+effect-এর বদলে সরাসরি derive করা হয় — অতিরিক্ত render এড়াতে
  const summary = useMemo(() => {
    const s = { present: 0, absent: 0, sick: 0, leave: 0 };
    Object.values(attendance).forEach(v => { s[v as AttStatus]++; });
    return s;
  }, [attendance]);

  const setAllStatus = (status: AttStatus) => { const u: Record<string, AttStatus> = {}; students.forEach(s => { u[s.id] = status; }); setAttendance(u); };

  // বাগ ফিক্স #৯ — বিদ্যমান হাজিরা edit করার আগে confirmation দেখানো হচ্ছে
  const handleSave = () => {
    if (!selectedClass || !userData?.madrasahId) return;
    if (existingRecord && effectivelyOnline) {
      setShowEditConfirm(true);
    } else {
      performSave();
    }
  };

  const performSave = async () => {
    if (!selectedClass || !userData?.madrasahId) return;
    setShowEditConfirm(false);
    setSaving(true);
    const docId = `ATT_${selectedClass}_${selectedDate}`;
    const mid = userData.madrasahId;
    const isEdit = existingRecord;

    // T41 Hostel Attendance — শুধুমাত্র যেসব ছাত্র আসলে হোস্টেলে থাকে (roomId assigned)।
    // পুরো ক্লাসকে hostel resident ধরে নেওয়া ভুল — Blueprint M17: T41 সম্পূর্ণ আলাদা, এবং
    // Hostel module (hostel/page.tsx)-এর সাথে consistent থাকতে একই per-student docId scheme
    // ব্যবহার করা হচ্ছে (HATT_{studentId}_{date}) — যাতে দুই জায়গার লেখা একে অপরকে নষ্ট না করে।
    const hostelResidents = students.filter(s => !!s.roomId);

    try {
      if (effectivelyOnline) {
        // Online: Firebase-এ Batched Write — v1.0 R06 (T14 + T41 atomic)
        const batch = writeBatch(db);

        batch.set(doc(db, 'student_attendance', docId), {
          id: docId, madrasahId: mid, classId: selectedClass,
          date: selectedDate, attendance,
          createdBy: userData.id, updatedBy: userData.id,
          createdAt: serverTimestamp(), updatedAt: serverTimestamp(), status: 'active',
          // বাগ ফিক্স #৯ — Edit audit trail: কে, কখন, আগে কী ছিল
          ...(isEdit ? {
            lastModifiedBy: userData.id,
            lastModifiedAt: serverTimestamp(),
            previousAttendance: previousAttendance || {},
          } : {}),
        }, { merge: true });

        hostelResidents.forEach(s => {
          const academicStatus = attendance[s.id] || 'present';
          const present = academicStatus === 'present' || academicStatus === 'sick';
          batch.set(doc(db, 'hostel_attendance', `HATT_${s.id}_${selectedDate}`), {
            studentId: s.id,
            date: selectedDate,
            presenceStatus: present ? 'present' : 'absent',
            mealBreakfast: present, mealLunch: present, mealDinner: present,
            madrasahId: mid,
            createdBy: userData.id, updatedBy: userData.id,
            createdAt: serverTimestamp(), updatedAt: serverTimestamp(), status: 'active',
          }, { merge: true });
        });

        await batch.commit();

        if (isEdit) {
          await logAuditEvent({
            madrasahId: mid,
            action: 'attendance_edited',
            severity: 'warning',
            performedBy: userData.id,
            targetCollection: 'student_attendance',
            targetId: docId,
            details: { classId: selectedClass, date: selectedDate, previousAttendance, newAttendance: attendance },
          });
        }

        // M05 — অনুপস্থিতি Notification SMS (fire-and-forget, শূন্য-খরচ API Route)
        // শুধু "নতুন করে absent হওয়া" ছাত্রদের ID পাঠানো হচ্ছে — before/after diff
        // client-এই করা হচ্ছে, যাতে হাজিরা সংশোধনে বারবার SMS না যায়।
        const prevMap = previousAttendance || {};
        const newlyAbsentIds = Object.entries(attendance)
          .filter(([sid, status]) => status === 'absent' && prevMap[sid] !== 'absent')
          .map(([sid]) => sid);
        if (newlyAbsentIds.length > 0) {
          auth.currentUser?.getIdToken().then(idToken => {
            fetch('/api/notify/absence', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
              body: JSON.stringify({ date: selectedDate, studentIds: newlyAbsentIds }),
            }).catch(e => console.error('absence notify failed:', e));
          });
        }

        showToast('success', isEdit ? t('attendanceUpdated') : t('savedOnline'));
        setExistingRecord(true);
        setPreviousAttendance(attendance);
      } else {
        // Offline: Queue-এ রাখো — v1.3 §8.1
        await offlineQueue.addToQueue({
          madrasahId: mid,
          type: 'attendance',
          action: 'create',
          collectionPath: 'student_attendance',
          data: {
            docId, id: docId, madrasahId: mid, classId: selectedClass,
            date: selectedDate, attendance,
            createdBy: userData.id, updatedBy: userData.id, status: 'active',
          },
        });

        // হোস্টেল আবাসিক ছাত্রদের জন্য আলাদা per-student queue entry — Hostel module-এর সাথে consistent
        for (const s of hostelResidents) {
          const academicStatus = attendance[s.id] || 'present';
          const present = academicStatus === 'present' || academicStatus === 'sick';
          await offlineQueue.addToQueue({
            madrasahId: mid,
            type: 'hostel_attendance',
            action: 'create',
            collectionPath: 'hostel_attendance',
            data: {
              docId: `HATT_${s.id}_${selectedDate}`,
              studentId: s.id, date: selectedDate,
              presenceStatus: present ? 'present' : 'absent',
              mealBreakfast: present, mealLunch: present, mealDinner: present,
              madrasahId: mid, createdBy: userData.id, updatedBy: userData.id, status: 'active',
            },
          });
        }

        showToast('success', t('savedOffline'));
        setExistingRecord(true);
      }
    } catch (e) {
      console.error(e);
      showToast('error', t('errorSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {/* Offline indicator */}
          {!effectivelyOnline && (
            <div className="flex items-center gap-2 bg-orange-50 text-orange-700 text-sm px-3 py-2 rounded-lg border border-orange-200">
              <WifiOff size={14} />
              {t('offlineModeBadge')}
            </div>
          )}
        </div>
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('class')}</label>
              <select value={selectedClass} onChange={e => setSelectedClass(e.target.value)} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                <option value="">{t('selectClassPlaceholder')}</option>
                {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('date')}</label>
              <input type="date" value={selectedDate} onChange={e => setSelectedDate(e.target.value)} max={new Date().toISOString().split('T')[0]} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
            </div>
            <div className="flex items-end">
              {existingRecord && <span className="flex items-center gap-2 text-sm text-green-600 bg-green-50 px-3 py-2 rounded-lg border border-green-200"><CheckCircle size={16} /> {t('recordExistsBadge')}</span>}
            </div>
          </div>
        </div>
        {selectedClass && students.length > 0 && (<>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(Object.keys(STATUS_LABELS) as AttStatus[]).map(s => (
              <div key={s} className={`rounded-xl p-3 border ${STATUS_COLORS[s]}`}>
                <p className="text-xs font-medium">{STATUS_LABELS[s]}</p>
                <p className="text-2xl font-bold mt-1">{summary[s]}</p>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <span className="text-sm text-gray-500 flex items-center mr-2">{t('markAllForLabel')}</span>
            {(Object.keys(STATUS_LABELS) as AttStatus[]).map(s => (
              <button key={s} onClick={() => setAllStatus(s)} className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${STATUS_COLORS[s]}`}>{STATUS_LABELS[s]}</button>
            ))}
          </div>
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
              <ClipboardList size={18} className="text-[#1B4F72]" />
              <h2 className="font-semibold text-gray-900">{t('studentListHeading')}</h2>
              <span className="ml-auto text-xs text-gray-500">{students.length}{t('peopleCountSuffix')}</span>
            </div>
            <div className="divide-y divide-gray-50">
              {fetching ? [...Array(5)].map((_, i) => <Skeleton key={i} height="h-14" className="mx-4 my-2" />) :
                students.map((student, idx) => (
                  <div key={student.id} className="flex items-center gap-4 px-4 py-3 hover:bg-gray-50">
                    <span className="text-xs text-gray-400 w-6 text-right">{idx + 1}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-medium text-gray-900 truncate">{student.nameBangla || student.name}</p>
                      {student.rollNo && <p className="text-xs text-gray-400">{t('rollShort')}: {student.rollNo}</p>}
                    </div>
                    <div className="flex gap-1.5">
                      {(Object.keys(STATUS_LABELS) as AttStatus[]).map(s => (
                        <button key={s} onClick={() => setAttendance(prev => ({ ...prev, [student.id]: s }))}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-all ${attendance[student.id] === s ? STATUS_COLORS[s] + ' shadow-sm' : 'bg-gray-50 text-gray-400 border-gray-200 hover:bg-gray-100'}`}
                          title={STATUS_LABELS[s]} aria-label={STATUS_LABELS[s]}>
                          {s === 'present' ? '✓' : s === 'absent' ? '✗' : s === 'sick' ? t('sickShort') : t('leaveShort')}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          </div>
          <div className="sticky bottom-4">
            <button onClick={handleSave} disabled={saving || checkingExisting} className="w-full sm:w-auto flex items-center justify-center gap-2 bg-[#1B4F72] text-white px-8 py-3 rounded-xl hover:bg-[#154066] font-medium shadow-lg disabled:opacity-50">
              {!saving && effectivelyOnline && <Save size={18} />}
              {!saving && !effectivelyOnline && <Smartphone size={18} />}
              {saving ? tc('saving') : effectivelyOnline ? (existingRecord ? t('updateAttendanceButton') : t('saveAttendance')) : t('offlineSaveButton')}
            </button>
          </div>
        </>)}
        {selectedClass && students.length === 0 && !fetching && (
          <EmptyState icon={ClipboardList} title={t('noStudentsInClassMessage')} />
        )}
        {!selectedClass && (
          <EmptyState icon={ClipboardList} title={t('noClassSelectedMessage')} />
        )}
      </div>

      <ConfirmDialog
        isOpen={showEditConfirm}
        title={t('editConfirmTitle')}
        message={t('editConfirmMessage')}
        confirmLabel={t('editConfirmButton')}
        variant="info"
        onConfirm={performSave}
        onCancel={() => setShowEditConfirm(false)}
      />
    </DashboardLayout>
  );
}
