'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, Star } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface Student {
  id: string;
  nameBangla: string;
  name: string;
  studentId: string;
  classId?: string;
  akhlaqRating?: number;   // Blueprint T12 field — 1-5 scale
  akhlaqNote?: string;
  fatherName?: string;
}

const RATING_COLOR: Record<number, string> = {
  5: 'text-green-700 bg-green-100',
  4: 'text-blue-700 bg-blue-100',
  3: 'text-yellow-700 bg-yellow-100',
  2: 'text-orange-700 bg-orange-100',
  1: 'text-red-700 bg-red-100',
};

function getRatingLabel(t: (k: string) => string, rating: number): { label: string; color: string } | undefined {
  const keys: Record<number, string> = {
    5: 'pages.akhlaq-report.ratingExcellent',
    4: 'pages.akhlaq-report.ratingGood',
    3: 'pages.akhlaq-report.ratingAverage',
    2: 'pages.akhlaq-report.ratingWeak',
    1: 'pages.akhlaq-report.ratingUnacceptable',
  };
  if (!keys[rating]) return undefined;
  return { label: t(keys[rating]), color: RATING_COLOR[rating] };
}

function StarDisplay({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(n => (
        <Star
          key={n}
          size={13}
          className={n <= rating ? 'text-yellow-400 fill-yellow-400' : 'text-gray-300'}
        />
      ))}
    </div>
  );
}

function akhlaqExcelColumns(t: (k: string) => string, classes: Record<string, string>): ExportColumn<Student>[] {
  return [
    { header: t('pages.akhlaq-report.colName'), accessor: r => r.nameBangla || r.name },
    { header: t('pages.akhlaq-report.colId'), accessor: r => r.studentId },
    { header: t('pages.akhlaq-report.colClass'), accessor: r => r.classId ? (classes[r.classId] || '—') : '—' },
    { header: t('pages.akhlaq-report.colFatherName'), accessor: r => r.fatherName || '—' },
    { header: t('pages.akhlaq-report.colRating'), accessor: r => r.akhlaqRating || 0 },
    { header: t('pages.akhlaq-report.colEvaluation'), accessor: r => getRatingLabel(t, r.akhlaqRating || 0)?.label || '—' },
    { header: t('pages.akhlaq-report.colComment'), accessor: r => r.akhlaqNote || '—' },
  ];
}

export default function AkhlaqReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [filterRating, setFilterRating] = useState('');
  const [classList, setClassList] = useState<Array<{ id: string; nameBangla?: string; name: string }>>([]);
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [studSnap, classSnap, setSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS),
          where('madrasahId', '==', userData.madrasahId),
        )),
      ]);
      const classMap: Record<string, string> = {};
      const classArr: Array<{ id: string; nameBangla?: string; name: string }> = [];
      classSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name: string };
        classMap[d.id] = data.nameBangla || data.name;
        classArr.push({ id: d.id, ...data });
      });
      setClasses(classMap);
      setClassList(classArr);
      // Only students with akhlaqRating set
      const all = studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[];
      setStudents(all.filter(s => typeof s.akhlaqRating === 'number'));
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
    const matchClass  = !filterClass  || s.classId === filterClass;
    const matchRating = !filterRating || String(s.akhlaqRating) === filterRating;
    return matchSearch && matchClass && matchRating;
  });

  // Average rating
  const avg = students.length
    ? (students.reduce((sum, s) => sum + (s.akhlaqRating || 0), 0) / students.length).toFixed(2)
    : '—';

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.akhlaq-report.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.akhlaq-report.subtitle')}</p>
          </div>
          <div className="ml-auto print:hidden">
            <ReportExportBar
              printableElementId="printable-akhlaq-report"
              filename="akhlaq-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={akhlaqExcelColumns(t, classes)}
            />
          </div>
        </div>

        {/* Summary cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white rounded-xl border border-gray-200 p-3 text-center col-span-1">
            <p className="text-xl font-bold text-gray-900">{students.length}</p>
            <p className="text-xs text-gray-500">{t('pages.akhlaq-report.statTotal')}</p>
          </div>
          <div className="bg-white rounded-xl border border-yellow-200 p-3 text-center col-span-1">
            <p className="text-xl font-bold text-yellow-600">{avg}</p>
            <p className="text-xs text-gray-500">{t('pages.akhlaq-report.statAvgRating')}</p>
          </div>
          {[5, 4, 3, 2, 1].map(r => (
            <div key={r} className="bg-white rounded-xl border border-gray-200 p-3 text-center cursor-pointer hover:border-gray-300"
              onClick={() => setFilterRating(filterRating === String(r) ? '' : String(r))}>
              <p className="text-xl font-bold text-gray-900">{students.filter(s => s.akhlaqRating === r).length}</p>
              <p className="text-xs text-gray-500">{getRatingLabel(t, r)?.label}</p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.akhlaq-report.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]" />
          </div>
          <select value={filterClass} onChange={e => setFilterClass(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            <option value="">{t('allClasses')}</option>
            {classList.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
          </select>
          <select value={filterRating} onChange={e => setFilterRating(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            <option value="">{t('pages.akhlaq-report.allRatings')}</option>
            {[5,4,3,2,1].map(r => <option key={r} value={r}>{r} — {getRatingLabel(t, r)?.label}</option>)}
          </select>
        </div>

        {/* Table */}
        {fetching ? (
          <SkeletonList count={4} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : filtered.length === 0 ? (
          <EmptyState icon={Star} title={t('noRecords')} description={t('pages.akhlaq-report.emptyHint')} />
        ) : (
          <div id="printable-akhlaq-report" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colId')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colClass')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colFatherName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colRating')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colEvaluation')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.akhlaq-report.colComment')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((s, i) => {
                  const rating = s.akhlaqRating || 0;
                  const rInfo = getRatingLabel(t, rating);
                  return (
                    <tr key={s.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{s.nameBangla || s.name}</td>
                      <td className="px-4 py-3 text-gray-500 font-mono text-xs">{s.studentId}</td>
                      <td className="px-4 py-3 text-gray-600">{s.classId ? (classes[s.classId] || '—') : '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{s.fatherName || '—'}</td>
                      <td className="px-4 py-3"><StarDisplay rating={rating} /></td>
                      <td className="px-4 py-3">
                        {rInfo && (
                          <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${rInfo.color}`}>
                            {rInfo.label}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-500 text-xs">{s.akhlaqNote || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t">
              {t('pages.akhlaq-report.footerSummary', { count: filtered.length, avg })}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
