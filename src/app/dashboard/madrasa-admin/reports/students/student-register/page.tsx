'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, orderBy, limit, startAfter, type DocumentSnapshot, type QueryConstraint } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, User } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import Image from 'next/image';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { SkeletonGrid } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';

interface Student {
  id: string;
  nameBangla: string;
  name: string;
  studentId: string;
  classId?: string;
  sectionId?: string;
  fatherName?: string;
  motherName?: string;
  mobile?: string;
  address?: string;
  dateOfBirth?: string;
  photoUrl?: string;
  admissionDate?: string;
  status: string;
}

function studentRegisterExcelColumns(t: (k: string) => string, classes: Record<string, string>): ExportColumn<Student>[] {
  return [
    { header: t('pages.student-register.colName'), accessor: r => r.nameBangla || r.name },
    { header: t('pages.student-register.colId'), accessor: r => r.studentId },
    { header: t('pages.student-register.colClass'), accessor: r => r.classId ? (classes[r.classId] || '—') : '—' },
    { header: t('pages.student-register.colFatherName'), accessor: r => r.fatherName || '—' },
    { header: t('pages.student-register.colMobile'), accessor: r => r.mobile || '—' },
    { header: t('pages.student-register.colAdmissionDate'), accessor: r => r.admissionDate || '—' },
  ];
}

export default function StudentRegisterReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [classList, setClassList] = useState<Array<{ id: string; nameBangla?: string; name: string }>>([]);
  const [fetching, setFetching] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const PAGE_SIZE = 50;
  const [lastDoc, setLastDoc] = useState<DocumentSnapshot | null>(null);
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(setSnap => {
        if (setSnap.docs.length > 0) {
          setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  // C7 ফিক্স — Blueprint M21 "সব Report-এ Server-side Pagination (max 50 per page)"।
  // ক্লাস filter দিলে সরাসরি সার্ভারে classId filter (সাধারণত একটা ক্লাসের ছাত্র সংখ্যা
  // এমনিতেই ছোট); ক্লাস filter না থাকলে cursor-based পাতা-ভিত্তিক লোড (৫০ জন করে)।
  const fetchData = useCallback(async (reset: boolean) => {
    if (!userData?.madrasahId) return;
    try {
      const baseConstraints: QueryConstraint[] = [
        where('madrasahId', '==', userData.madrasahId),
        where('status', '==', 'active'),
      ];

      if (reset) {
        const classSnap = await getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        ));
        const classMap: Record<string, string> = {};
        const classArr: Array<{ id: string; nameBangla?: string; name: string }> = [];
        classSnap.docs.forEach(d => {
          const data = d.data() as { nameBangla?: string; name: string };
          classMap[d.id] = data.nameBangla || data.name;
          classArr.push({ id: d.id, ...data });
        });
        setClasses(classMap);
        setClassList(classArr);
      }

      let studQuery;
      if (filterClass) {
        // একটা নির্দিষ্ট ক্লাস — সরাসরি সার্ভারে filter, সাধারণত ছোট সেট, pagination দরকার নেই
        studQuery = query(collection(db, COLLECTIONS.STUDENTS), ...baseConstraints,
          where('classId', '==', filterClass));
        const studSnap = await getDocs(studQuery);
        setStudents(studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
        setHasMore(false);
        setLastDoc(null);
      } else {
        // সব ক্লাস — cursor-based pagination, ৫০ জন করে
        const constraints: QueryConstraint[] = [...baseConstraints, orderBy('nameBangla'), limit(PAGE_SIZE)];
        if (!reset && lastDoc) constraints.push(startAfter(lastDoc));
        studQuery = query(collection(db, COLLECTIONS.STUDENTS), ...constraints);
        const studSnap = await getDocs(studQuery);
        const newStudents = studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[];
        setStudents(prev => reset ? newStudents : [...prev, ...newStudents]);
        setLastDoc(studSnap.docs.length > 0 ? studSnap.docs[studSnap.docs.length - 1] : null);
        setHasMore(studSnap.docs.length === PAGE_SIZE);
      }
    } finally {
      setFetching(false);
      setLoadingMore(false);
    }
  }, [userData?.madrasahId, filterClass, lastDoc]);

  useEffect(() => { fetchData(true); }, [userData?.madrasahId, filterClass]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = () => fetchData(false);

  const filtered = students.filter(s => {
    const matchSearch = !search ||
      (s.nameBangla || '').toLowerCase().includes(search.toLowerCase()) ||
      (s.name || '').toLowerCase().includes(search.toLowerCase()) ||
      (s.studentId || '').toLowerCase().includes(search.toLowerCase());
    const matchClass = !filterClass || s.classId === filterClass;
    return matchSearch && matchClass;
  });

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.student-register.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.student-register.subtitle')}</p>
          </div>
          <div className="ml-auto print:hidden">
            <ReportExportBar
              printableElementId="printable-student-register"
              filename="student-register-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={studentRegisterExcelColumns(t, classes)}
            />
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.student-register.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <select value={filterClass} onChange={e => setFilterClass(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            <option value="">{t('allClasses')}</option>
            {classList.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
          </select>
        </div>

        <div className="text-xs text-gray-500 print:hidden">
          {t('pages.student-register.totalActive', { count: filtered.length })}
        </div>

        {fetching ? (
          <SkeletonGrid count={6} cols="grid-cols-1 sm:grid-cols-2 lg:grid-cols-3" height="h-28" />
        ) : filtered.length === 0 ? (
          <EmptyState title={t('noRecords')} />
        ) : (
          <>
            {/* Card view — Blueprint R02: ছবিসহ, Lazy Load */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 print:grid-cols-3">
              {filtered.map(s => (
                <div key={s.id} className="bg-white rounded-xl border border-gray-200 p-3 flex items-start gap-3">
                  {/* Photo — lazy load via next/image */}
                  <div className="flex-shrink-0 w-14 h-16 rounded-lg overflow-hidden bg-gray-100 border border-gray-200">
                    {s.photoUrl ? (
                      <Image
                        src={s.photoUrl}
                        alt={s.nameBangla || s.name}
                        width={56}
                        height={64}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center">
                        <User size={20} className="text-gray-400" />
                      </div>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-gray-900 text-sm truncate">{s.nameBangla || s.name}</p>
                    <p className="text-xs text-gray-400 font-mono mt-0.5">{s.studentId}</p>
                    <div className="mt-1.5 space-y-0.5 text-xs text-gray-500">
                      <p>{t('pages.student-register.cardClassLabel', { value: s.classId ? (classes[s.classId] || '—') : '—' })}</p>
                      <p>{t('pages.student-register.cardFatherLabel', { value: s.fatherName || '—' })}</p>
                      {s.mobile && <p>{t('pages.student-register.cardMobileLabel', { value: s.mobile })}</p>}
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Print-friendly table view */}
            <div id="printable-student-register" className="hidden print:block">
              <div className="table-wrapper">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-gray-100 border border-gray-300">
                    <th className="border border-gray-300 px-2 py-1 text-left">#</th>
                    <th className="border border-gray-300 px-2 py-1 text-left">{t('pages.student-register.colName')}</th>
                    <th className="border border-gray-300 px-2 py-1 text-left">{t('pages.student-register.colId')}</th>
                    <th className="border border-gray-300 px-2 py-1 text-left">{t('pages.student-register.colClass')}</th>
                    <th className="border border-gray-300 px-2 py-1 text-left">{t('pages.student-register.colFatherName')}</th>
                    <th className="border border-gray-300 px-2 py-1 text-left">{t('pages.student-register.colMobile')}</th>
                    <th className="border border-gray-300 px-2 py-1 text-left">{t('pages.student-register.colAdmissionDate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s, i) => (
                    <tr key={s.id} className="border border-gray-200">
                      <td className="border border-gray-200 px-2 py-1">{i + 1}</td>
                      <td className="border border-gray-200 px-2 py-1 font-medium">{s.nameBangla || s.name}</td>
                      <td className="border border-gray-200 px-2 py-1 font-mono">{s.studentId}</td>
                      <td className="border border-gray-200 px-2 py-1">{s.classId ? (classes[s.classId] || '—') : '—'}</td>
                      <td className="border border-gray-200 px-2 py-1">{s.fatherName || '—'}</td>
                      <td className="border border-gray-200 px-2 py-1">{s.mobile || '—'}</td>
                      <td className="border border-gray-200 px-2 py-1">{s.admissionDate || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>

            {/* Load More — শুধু "সব শ্রেণি" mode-এ, cursor pagination */}
            {!filterClass && hasMore && (
              <div className="flex justify-center print:hidden">
                <button
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                >
                  {loadingMore ? t('pages.student-register.loadingMore') : t('pages.student-register.loadMoreButton')}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
