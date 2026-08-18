'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc,
  query, where, orderBy, limit, startAfter, startAt, endAt, serverTimestamp, getCountFromServer,
  type QueryConstraint, type QueryDocumentSnapshot, type DocumentData
} from 'firebase/firestore';
import { db, auth } from '@/lib/firebase';
import { reserveStudentIdRange } from '@/lib/idCounters';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { EmptyState } from '@/components/ui/EmptyState';
import { useOnlineStatus } from '@/hooks/useOnlineStatus';
import { offlineQueue } from '@/lib/offlineQueue';
import { Plus, Search, GraduationCap, Edit2, Trash2, Eye, WifiOff, ChevronLeft, ChevronRight, FileSpreadsheet } from 'lucide-react';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface Student {
  id?: string;
  studentId: string;       // STU-{YEAR}-{serial}
  nameBangla: string;
  name: string;
  fatherName: string;
  motherName: string;
  phone: string;
  address: string;
  classId: string;
  className: string;
  rollNo: string;
  admissionDate: string;
  gender: 'male' | 'female';
  isOrphan: boolean;
  akhlaqRating: 'excellent' | 'good' | 'average' | 'poor';
  madrasahId: string;
  status: string;
  createdAt: unknown;
}

export default function StudentsPage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const { effectivelyOnline } = useOnlineStatus();
  const t = useTranslations('student');
  const tc = useTranslations('common');

  const AKHLAQ: Record<string, string> = {
    excellent: t('akhlaqExcellent'), good: t('akhlaqGood'),
    average: t('akhlaqAverage'), poor: t('akhlaqPoor'),
  };

  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string; nameBangla?: string }>>([]);
  const [fetching, setFetching] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [filterClass, setFilterClass] = useState('');
  // Server-side search — Blueprint R04 (client-side page filtering সমাধান, নিচে দেখুন)
  const [searchResults, setSearchResults] = useState<Student[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchCapped, setSearchCapped] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [viewStudent, setViewStudent] = useState<Student | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [saving, setSaving] = useState(true);

  // সার্চ টাইপ করার ৪০০ms পর query চালানো হবে (debounce — বারবার Firestore call এড়াতে)
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(searchTerm.trim()), 400);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  // Pagination — Blueprint R04 (max 50 per page, cursor-based startAfter())
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  const emptyForm: {
    nameBangla: string; name: string; fatherName: string; motherName: string;
    phone: string; address: string; classId: string; rollNo: string;
    admissionDate: string; gender: 'male' | 'female'; isOrphan: boolean;
    akhlaqRating: 'excellent' | 'good' | 'average' | 'poor';
  } = {
    nameBangla: '', name: '', fatherName: '', motherName: '',
    phone: '', address: '', classId: '', rollNo: '',
    admissionDate: new Date().toISOString().split('T')[0],
    gender: 'male', isOrphan: false, akhlaqRating: 'good',
  };
  const [form, setForm] = useState(emptyForm);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal', 'teacher', 'accountant')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors, classId: string = filterClass) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;

      const constraints: QueryConstraint[] = [
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
      ];
      if (classId) constraints.push(where('classId', '==', classId));
      constraints.push(orderBy('nameBangla'));
      if (cursor) constraints.push(startAfter(cursor));
      constraints.push(limit(PAGE_SIZE));

      const countConstraints: QueryConstraint[] = [
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
      ];
      if (classId) countConstraints.push(where('classId', '==', classId));

      const [studSnap, classSnap, countSnap] = await Promise.all([
        getDocs(query(collection(db, 'students'), ...constraints)),
        getDocs(query(collection(db, 'classes'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getCountFromServer(query(collection(db, 'students'), ...countConstraints)),
      ]);

      setStudents(studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
      setClasses(classSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string }>);
      setTotalCount(countSnap.data().count);
      setHasNextPage(studSnap.docs.length === PAGE_SIZE);

      // পরের page-এর জন্য cursor সংরক্ষণ
      const lastDoc = studSnap.docs[studSnap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, pageCursors, filterClass]);

  useEffect(() => {
    if (userData?.madrasahId) fetchData(0, [null]).catch(() => showToast('error', t('errorLoadFailed')));
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  // ক্লাস ফিল্টার বদলালে server-side query আবার চালাও, pagination প্রথম পাতায় reset
  const isFirstClassRender = useRef(true);
  useEffect(() => {
    if (isFirstClassRender.current) { isFirstClassRender.current = false; return; }
    if (userData?.madrasahId) fetchData(0, [null], filterClass).catch(() => showToast('error', t('errorLoadFailed')));
  }, [filterClass]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Server-side Search — পুরো মাদ্রাসার সব ছাত্রের মধ্যে খোঁজে (শুধু বর্তমান পাতায় নয়) ──
  // Firestore-এ native "OR"/full-text search নেই, তাই নাম (nameBangla) ও Student ID —
  // দুটো ক্ষেত্রে prefix-range query আলাদাভাবে চালিয়ে merge করা হয়েছে।
  useEffect(() => {
    const runSearch = async () => {
      if (!userData?.madrasahId || !debouncedSearch) {
        setSearchResults(null);
        setSearchCapped(false);
        return;
      }
      setSearching(true);
      try {
        const mid = userData.madrasahId;
        const term = debouncedSearch;
        const endTerm = term + '\uf8ff';
        const SEARCH_LIMIT = 30;

        const nameConstraints: QueryConstraint[] = [
          where('madrasahId', '==', mid),
          where('status', '==', 'active'),
        ];
        if (filterClass) nameConstraints.push(where('classId', '==', filterClass));
        nameConstraints.push(orderBy('nameBangla'), startAt(term), endAt(endTerm), limit(SEARCH_LIMIT));

        const queries = [getDocs(query(collection(db, 'students'), ...nameConstraints))];

        // Student ID দিয়ে খোঁজা — শুধু ক্লাস ফিল্টার না থাকলে (ID মাদ্রাসাব্যাপী unique)
        if (!filterClass) {
          const idConstraints: QueryConstraint[] = [
            where('madrasahId', '==', mid),
            where('status', '==', 'active'),
            orderBy('studentId'), startAt(term.toUpperCase()), endAt(term.toUpperCase() + '\uf8ff'),
            limit(SEARCH_LIMIT),
          ];
          queries.push(getDocs(query(collection(db, 'students'), ...idConstraints)));
        }

        const snaps = await Promise.all(queries);
        const merged = new Map<string, Student>();
        let cappedAny = false;
        for (const snap of snaps) {
          if (snap.docs.length === SEARCH_LIMIT) cappedAny = true;
          for (const d of snap.docs) merged.set(d.id, { id: d.id, ...d.data() } as Student);
        }
        const list = Array.from(merged.values()).sort((a, b) => (a.nameBangla || a.name).localeCompare(b.nameBangla || b.name, 'bn'));
        setSearchResults(list);
        setSearchCapped(cappedAny);
      } catch {
        showToast('error', t('errorLoadFailed'));
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    };
    runSearch();
  }, [debouncedSearch, filterClass, userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchData(pageIndex + 1).catch(() => showToast('error', t('errorLoadFailed')));
  const goToPrevPage = () => pageIndex > 0 && fetchData(pageIndex - 1).catch(() => showToast('error', t('errorLoadFailed')));
  const refreshCurrentPage = () => fetchData(pageIndex).catch(() => showToast('error', t('errorLoadFailed')));

  // বাগ ফিক্স #৭ — একই শ্রেণিতে দুইজন ছাত্রের একই Roll Number থাকতে পারবে না
  const isRollNumberDuplicate = async (classId: string, rollNo: string, excludeId?: string): Promise<boolean> => {
    if (!rollNo.trim() || !classId) return false;
    const snap = await getDocs(query(
      collection(db, 'students'),
      where('madrasahId', '==', userData!.madrasahId),
      where('classId', '==', classId),
      where('rollNo', '==', rollNo.trim()),
      where('status', '==', 'active')
    ));
    if (excludeId) {
      return snap.docs.some(d => d.id !== excludeId);
    }
    return !snap.empty;
  };

  // Generate student ID: STU-{YEAR}-{serial} — Blueprint M04
  // বাগ ফিক্স — আগে getCountFromServer() থেকে সরাসরি serial বের করা হতো, কোনো
  // lock ছাড়াই — দুইজন Admin একসাথে ভর্তি করলে duplicate ID হতে পারত। এখন
  // transaction-safe counter (reserveStudentIdRange) ব্যবহার করা হচ্ছে।
  const generateStudentId = async (madrasahId: string): Promise<string> => {
    const year = new Date().getFullYear();
    const startSerial = await reserveStudentIdRange(madrasahId, year, 1);
    const serial = String(startSerial + 1).padStart(3, '0');
    return `STU-${year}-${serial}`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    if (!form.nameBangla.trim()) { showToast('error', t('errorNameBanglaRequired')); return; }

    // বাগ ফিক্স #৭ — Roll Number duplicate check
    if (form.classId && form.rollNo.trim()) {
      const isDuplicate = await isRollNumberDuplicate(form.classId, form.rollNo, editingId || undefined);
      if (isDuplicate) {
        showToast('error', t('errorRollDuplicate'));
        return;
      }
    }

    // Edit করার জন্য নেট আবশ্যক — শুধু নতুন ভর্তি Offline-এ সমর্থিত (v1.3 §৩.৪)
    if (editingId && !effectivelyOnline) {
      showToast('error', t('offlineEditBlocked'));
      return;
    }

    try {
      const cls = classes.find(c => c.id === form.classId);

      if (editingId) {
        await updateDoc(doc(db, 'students', editingId), {
          ...form,
          className: cls?.nameBangla || cls?.name || '',
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
        showToast('success', t('successUpdated'));
      } else if (!effectivelyOnline) {
        // ── Offline ছাত্র ভর্তি (ছবি ছাড়া) — Blueprint v1.3 §৮.৩ ──
        const tempId = `STU-OFFLINE-${Date.now()}`;
        await offlineQueue.addToQueue({
          madrasahId: userData.madrasahId,
          type: 'student_admit',
          action: 'create',
          collectionPath: 'students',
          data: {
            ...form,
            studentId: tempId,
            className: cls?.nameBangla || cls?.name || '',
            photo: null,
            isOfflineTemp: true,
            madrasahId: userData.madrasahId,
            status: 'active',
            createdBy: userData.id,
            updatedBy: userData.id,
          },
        });
        showToast('success', t('successOfflineSubmitted', { tempId }));
      } else {
        const studentId = await generateStudentId(userData.madrasahId);
        const newDocRef = await addDoc(collection(db, 'students'), {
          ...form,
          studentId,
          className: cls?.nameBangla || cls?.name || '',
          madrasahId: userData.madrasahId,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData.id,
          updatedBy: userData.id,
        });
        showToast('success', t('successAdmitted', { studentId }));

        // M04 — ভর্তি Confirmation SMS (fire-and-forget, শূন্য-খরচ API Route —
        // দেখুন src/app/api/notify/admission/route.ts)
        auth.currentUser?.getIdToken().then(idToken => {
          fetch('/api/notify/admission', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}) },
            body: JSON.stringify({ studentId: newDocRef.id }),
          }).catch(e => console.error('admission notify failed:', e));
        });
      }
      setShowForm(false);
      setEditingId(null);
      setForm(emptyForm);
      refreshCurrentPage();
    } catch (e) { console.error(e); showToast('error', t('errorSaveFailed')); }
    finally { setSaving(false); }
  };

  const handleEdit = (s: Student) => {
    setForm({
      nameBangla: s.nameBangla || '', name: s.name || '',
      fatherName: s.fatherName || '', motherName: s.motherName || '',
      phone: s.phone || '', address: s.address || '',
      classId: s.classId || '', rollNo: s.rollNo || '',
      admissionDate: s.admissionDate || '',
      gender: (s.gender || 'male') as 'male' | 'female', isOrphan: s.isOrphan || false,
      akhlaqRating: s.akhlaqRating || 'good',
    });
    setEditingId(s.id!);
    setShowForm(true);
  };

  // Soft delete — Blueprint R02
  const handleDelete = async (id: string) => {
    try {
      await updateDoc(doc(db, 'students', id), {
        status: 'deleted', updatedAt: serverTimestamp(), updatedBy: userData?.id,
      });
      showToast('success', t('successDeleted'));
      refreshCurrentPage();
    } catch { showToast('error', t('errorDeleteFailed')); }
    finally { setDeleteId(null); }
  };

  // debouncedSearch থাকলে server-side searchResults ব্যবহার হবে (পুরো মাদ্রাসাব্যাপী),
  // নাহলে বর্তমান পাতার students (classId filter আগে থেকেই server-side এ প্রয়োগ করা)
  const isSearchMode = debouncedSearch.length > 0;
  const filtered = isSearchMode ? (searchResults || []) : students;

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-3">
        {[...Array(6)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}
      </div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between no-print">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('totalActiveCount', { count: totalCount, page: pageIndex + 1 })}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.print()}
              className="flex items-center gap-2 border border-gray-300 text-gray-700 px-4 py-2 rounded-lg hover:bg-gray-50 text-sm font-medium"
            >
              {t('printList')}
            </button>
            {hasRole('madrasa_admin', 'principal') && (
              <>
                <a
                  href="/dashboard/madrasa-admin/students/import"
                  className="flex items-center gap-2 border border-[#1B4F72] text-[#1B4F72] px-4 py-2 rounded-lg hover:bg-[#1B4F72]/5 text-sm font-medium"
                >
                  <FileSpreadsheet size={16} /> {t('bulkImport')}
                </a>
                <button
                  onClick={() => { setForm(emptyForm); setEditingId(null); setShowForm(true); }}
                  className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg hover:bg-[#154066] text-sm font-medium"
                >
                  <Plus size={16} /> {t('newAdmission')}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Print Header — শুধু প্রিন্টে দৃশ্যমান (Blueprint v1.1 §২.৮) */}
        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{tc('appName')}</h2>
          <p className="text-base">{t('printSubtitle')}</p>
          <p className="text-sm">{t('printDateCount', { date: new Date().toLocaleDateString('bn-BD'), count: totalCount })}</p>
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-col sm:flex-row gap-3 no-print">
          <div className="flex-1 relative">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
            />
          </div>
          <select
            value={filterClass}
            onChange={e => setFilterClass(e.target.value)}
            className="border border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
          >
            <option value="">{t('allClasses')}</option>
            {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
          </select>
        </div>
        {(isSearchMode && searchCapped) && (
          <p className="text-xs text-amber-600 -mt-2">{t('searchPageWarning')}</p>
        )}
        {(isSearchMode && searching) && (
          <p className="text-xs text-gray-400 -mt-2">{tc('loading')}</p>
        )}

        {/* Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('columnStudent')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">ID</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('class')} / {t('rollShort')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('columnGuardian')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{tc('phone')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('viewModalAkhlaq')}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-4">
                      <EmptyState
                        icon={GraduationCap}
                        title={isSearchMode ? t('noResults') : t('noStudents')}
                        compact
                      />
                    </td>
                  </tr>
                ) : filtered.map(s => (
                  <tr key={s.id} className="hover:bg-gray-50 transition-colors group">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-[#1B4F72]/10 flex items-center justify-center text-[#1B4F72] text-xs font-semibold flex-shrink-0">
                          {(s.nameBangla || s.name || '?').charAt(0)}
                        </div>
                        <div>
                          <p className="font-medium text-gray-900">{s.nameBangla || s.name}</p>
                          {s.isOrphan && <span className="text-xs bg-orange-100 text-orange-600 px-1.5 py-0.5 rounded">{t('viewModalOrphan')}</span>}
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-gray-500 font-mono text-xs hidden sm:table-cell">{s.studentId}</td>
                    <td className="px-4 py-3 text-gray-600 hidden md:table-cell">
                      <span>{s.className}</span>
                      {s.rollNo && <span className="text-gray-400 ml-1">/ {t('rollShort')} {s.rollNo}</span>}
                    </td>
                    <td className="px-4 py-3 text-gray-600 hidden lg:table-cell">{s.fatherName || '—'}</td>
                    <td className="px-4 py-3 text-gray-600 hidden lg:table-cell">{s.phone || '—'}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="text-xs bg-green-50 text-green-700 px-2 py-0.5 rounded-full">
                        {AKHLAQ[s.akhlaqRating] || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1 justify-end">
                        <button onClick={() => setViewStudent(s)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-[#1B4F72] hover:bg-[#1B4F72]/10 rounded-lg" title={tc('view')} aria-label={tc('view')}>
                          <Eye size={15} />
                        </button>
                        {hasRole('madrasa_admin', 'principal') && (
                          <>
                            <button onClick={() => handleEdit(s)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg" title={tc('edit')} aria-label={tc('edit')}>
                              <Edit2 size={15} />
                            </button>
                            <button onClick={() => setDeleteId(s.id!)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title={tc('delete')} aria-label={tc('delete')}>
                              <Trash2 size={15} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Pagination — Blueprint R04 (search mode-এ capped flat list, cursor pagination প্রযোজ্য নয়) */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm no-print">
            <span className="text-gray-500">
              {isSearchMode
                ? t('filteredResultCount', { count: filtered.length })
                : t('pageShowingCount', { page: pageIndex + 1, shown: students.length, total: totalCount })}
            </span>
            {!isSearchMode && (
              <div className="flex items-center gap-2">
                <button
                  onClick={goToPrevPage}
                  disabled={pageIndex === 0 || fetching}
                  className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50"
                >
                  <ChevronLeft size={14} /> {tc('previous')}
                </button>
                <button
                  onClick={goToNextPage}
                  disabled={!hasNextPage || fetching}
                  className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50"
                >
                  {tc('next')} <ChevronRight size={14} />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Add/Edit Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-gray-100 sticky top-0 bg-white rounded-t-xl">
              <h2 className="text-lg font-semibold text-gray-900">
                {editingId ? t('editStudent') : t('newAdmission')}
              </h2>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              {!effectivelyOnline && !editingId && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start gap-2 text-xs text-amber-800">
                  <WifiOff size={14} className="flex-shrink-0 mt-0.5" />
                  <span>
                    {t('offlineAdmissionNotice')}
                  </span>
                </div>
              )}
              {!effectivelyOnline && editingId && (
                <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-start gap-2 text-xs text-red-700">
                  <WifiOff size={14} className="flex-shrink-0 mt-0.5" />
                  <span>{t('offlineEditBlocked')}</span>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('name')} *</label>
                  <input required value={form.nameBangla} onChange={e => setForm(p => ({ ...p, nameBangla: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('nameBanglaPlaceholder')} />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameEnglish')}</label>
                  <input value={form.name} onChange={e => setForm(p => ({ ...p, name: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('fatherName')} *</label>
                  <input required value={form.fatherName} onChange={e => setForm(p => ({ ...p, fatherName: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('motherName')}</label>
                  <input value={form.motherName} onChange={e => setForm(p => ({ ...p, motherName: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('class')} *</label>
                  <select required value={form.classId} onChange={e => setForm(p => ({ ...p, classId: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="">{t('selectClassPlaceholder')}</option>
                    {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('roll')}</label>
                  <input value={form.rollNo} onChange={e => setForm(p => ({ ...p, rollNo: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{tc('phone')}</label>
                  <input value={form.phone} onChange={e => setForm(p => ({ ...p, phone: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder="01XXXXXXXXX" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('admissionDate')}</label>
                  <input type="date" value={form.admissionDate} onChange={e => setForm(p => ({ ...p, admissionDate: e.target.value }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('gender')}</label>
                  <select value={form.gender} onChange={e => setForm(p => ({ ...p, gender: e.target.value as 'male' }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="male">{t('male')}</option>
                    <option value="female">{t('female')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('akhlaqRating')}</label>
                  <select value={form.akhlaqRating} onChange={e => setForm(p => ({ ...p, akhlaqRating: e.target.value as 'good' }))}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    {Object.entries(AKHLAQ).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('address')}</label>
                  <textarea value={form.address} onChange={e => setForm(p => ({ ...p, address: e.target.value }))} rows={2}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] resize-none" />
                </div>
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={form.isOrphan} onChange={e => setForm(p => ({ ...p, isOrphan: e.target.checked }))} className="w-4 h-4 rounded" />
                <span className="text-sm text-gray-700">{t('orphanCheckboxLabel')}</span>
              </label>
              <div className="flex gap-3 pt-2 border-t border-gray-100">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2.5 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving || (!!editingId && !effectivelyOnline)} className="flex-1 py-2.5 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : editingId ? tc('update') : t('admitSubmit')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Detail Modal */}
      {viewStudent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setViewStudent(null)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-[#1B4F72]/10 flex items-center justify-center text-[#1B4F72] text-lg font-bold">
                  {(viewStudent.nameBangla || viewStudent.name || '?').charAt(0)}
                </div>
                <div>
                  <h2 className="text-lg font-bold text-gray-900">{viewStudent.nameBangla}</h2>
                  <p className="text-xs font-mono text-gray-500">{viewStudent.studentId}</p>
                </div>
              </div>
            </div>
            <div className="p-5 space-y-3">
              {[
                [t('class'), viewStudent.className],
                [t('rollShort'), viewStudent.rollNo || '—'],
                [t('viewModalFather'), viewStudent.fatherName || '—'],
                [t('viewModalMother'), viewStudent.motherName || '—'],
                [t('viewModalMobile'), viewStudent.phone || '—'],
                [t('address'), viewStudent.address || '—'],
                [t('admissionDate'), viewStudent.admissionDate],
                [t('viewModalAkhlaq'), AKHLAQ[viewStudent.akhlaqRating]],
                [t('viewModalOrphan'), viewStudent.isOrphan ? tc('yes') : tc('no')],
              ].map(([label, value]) => (
                <div key={label} className="flex gap-3">
                  <span className="text-sm text-gray-500 w-24 flex-shrink-0">{label}</span>
                  <span className="text-sm text-gray-900">{value}</span>
                </div>
              ))}
            </div>
            <div className="px-5 pb-5">
              <button onClick={() => setViewStudent(null)} className="w-full py-2 border border-gray-300 rounded-lg text-sm hover:bg-gray-50">{tc('close')}</button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!deleteId}
        title={t('deleteStudent')}
        message={t('deleteConfirmDetail')}
        confirmLabel={`${tc('yes')}, ${tc('delete')}`}
        onConfirm={() => deleteId && handleDelete(deleteId)}
        onCancel={() => setDeleteId(null)}
      />
    </DashboardLayout>
  );
}
