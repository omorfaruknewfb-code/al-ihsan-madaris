'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, AlertTriangle } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { getAggregateCount } from '@/lib/stats';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// Blueprint R04 — এই report-এ আগে কোনো limit ছাড়াই পুরো collection fetch হতো।
// Search/filter/export ক্লায়েন্ট-সাইডে হয় বলে (Firestore substring search
// সমর্থন করে না) সম্পূর্ণ dataset আনা প্রয়োজন, কিন্তু বছরের পর বছর data জমতে
// থাকলে এটা unbounded হয়ে যেতে পারে। তাই একটা নিরাপত্তা cap (১০০০) যোগ করা
// হয়েছে + সঠিক Total সবসময় Aggregation Query দিয়ে (cap-এর বাইরেও নির্ভুল)।
const SAFETY_CAP = 1000;

interface Student {
  id: string;
  nameBangla: string;
  name: string;
  studentId: string;
  className?: string;
  classId?: string;
  fatherName?: string;
  mobile?: string;
  status: string;
  deletedAt?: unknown;
  updatedAt?: unknown;
}

const STATUS_COLOR: Record<string, string> = {
  deleted:  'bg-red-100 text-red-700',
  inactive: 'bg-gray-100 text-gray-600',
};
const STATUS_KEY: Record<string, string> = {
  deleted: 'statusDeleted', inactive: 'statusInactive',
};

function inactiveStudentsExcelColumns(classes: Record<string, string>, t: (k: string) => string): ExportColumn<Student>[] {
  return [
    { header: t('pages.inactive-students.colStudentName'), accessor: r => r.nameBangla || r.name },
    { header: 'ID', accessor: r => r.studentId },
    { header: t('pages.inactive-students.colClass'), accessor: r => r.classId ? (classes[r.classId] || '—') : '—' },
    { header: t('pages.inactive-students.colFather'), accessor: r => r.fatherName || '—' },
    { header: t('pages.inactive-students.colMobile'), accessor: r => r.mobile || '—' },
    { header: t('pages.inactive-students.colStatus'), accessor: r => STATUS_KEY[r.status] ? t(`pages.inactive-students.${STATUS_KEY[r.status]}`) : r.status },
  ];
}

export default function InactiveStudentsReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const [trueTotal, setTrueTotal] = useState<number | null>(null);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [studSnap, classSnap, setSnap, totalCount] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', 'in', ['deleted', 'inactive']),
          limit(SAFETY_CAP)
        )),
        getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId)
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS),
          where('madrasahId', '==', userData.madrasahId),
        )),
        getAggregateCount(db, COLLECTIONS.STUDENTS, userData.madrasahId, [where('status', 'in', ['deleted', 'inactive'])], false),
      ]);
      const classMap: Record<string, string> = {};
      classSnap.docs.forEach(d => {
        const data = d.data();
        classMap[d.id] = data.nameBangla || data.name || d.id;
      });
      setClasses(classMap);
      setStudents(studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
      setTrueTotal(totalCount);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = students.filter(s => {
    const matchSearch = !search ||
      (s.nameBangla || '').toLowerCase().includes(search.toLowerCase()) ||
      (s.studentId || '').toLowerCase().includes(search.toLowerCase());
    const matchStatus = !filterStatus || s.status === filterStatus;
    return matchSearch && matchStatus;
  });

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.inactive-students.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.inactive-students.subtitle')}</p>
          </div>
          <div className="ml-auto print:hidden">
            <ReportExportBar
              printableElementId="printable-inactive-students"
              filename="inactive-students-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={inactiveStudentsExcelColumns(classes, t)}
            />
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.inactive-students.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
            />
          </div>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
          >
            <option value="">{t('pages.inactive-students.allStatuses')}</option>
            <option value="deleted">{t('pages.inactive-students.statusDeleted')}</option>
            <option value="inactive">{t('pages.inactive-students.statusInactive')}</option>
          </select>
        </div>

        {/* Cap Warning — যদি সংগৃহীত রেকর্ড সংখ্যা প্রকৃত মোট থেকে কম হয় */}
        {trueTotal !== null && trueTotal > students.length && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg px-3 py-2 print:hidden">
            <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{t('pages.inactive-students.capWarning', { shown: students.length, total: trueTotal })}</span>
          </div>
        )}

        {/* Summary */}
        <div className="grid grid-cols-3 gap-4">
          <div className="bg-white rounded-xl border border-gray-200 p-4 text-center">
            <p className="text-2xl font-bold text-gray-900">{trueTotal ?? students.length}</p>
            <p className="text-xs text-gray-500">{t('pages.inactive-students.statTotal')}</p>
          </div>
          <div className="bg-white rounded-xl border border-red-200 p-4 text-center">
            <p className="text-2xl font-bold text-red-700">{students.filter(s => s.status === 'deleted').length}</p>
            <p className="text-xs text-red-500">{t('pages.inactive-students.statusDeleted')}</p>
          </div>
          <div className="bg-white rounded-xl border border-gray-200 p-4 text-center">
            <p className="text-2xl font-bold text-gray-600">{students.filter(s => s.status === 'inactive').length}</p>
            <p className="text-xs text-gray-500">{t('pages.inactive-students.statusInactive')}</p>
          </div>
        </div>

        {/* Table */}
        {fetching ? (
          <div className="space-y-2">
            <SkeletonList count={5} height="h-12" rounded="rounded-lg" />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState title={t('noRecords')} />
        ) : (
          <div id="printable-inactive-students" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b border-gray-200">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.inactive-students.colStudentName')}</th>
                  <th className="px-4 py-3 text-left">ID</th>
                  <th className="px-4 py-3 text-left">{t('pages.inactive-students.colClass')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.inactive-students.colFather')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.inactive-students.colMobile')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.inactive-students.colStatus')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((s, i) => {
                  const statusColor = STATUS_COLOR[s.status] || 'bg-gray-100 text-gray-600';
                  const statusLabel = STATUS_KEY[s.status] ? t(`pages.inactive-students.${STATUS_KEY[s.status]}`) : s.status;
                  return (
                    <tr key={s.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{s.nameBangla || s.name}</td>
                      <td className="px-4 py-3 text-gray-500 font-mono text-xs">{s.studentId}</td>
                      <td className="px-4 py-3 text-gray-600">{s.classId ? (classes[s.classId] || '—') : '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{s.fatherName || '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{s.mobile || '—'}</td>
                      <td className="px-4 py-3">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${statusColor}`}>
                          {statusLabel}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
