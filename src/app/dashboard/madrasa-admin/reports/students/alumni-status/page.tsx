'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, Users, AlertTriangle } from 'lucide-react';
import { COLLECTIONS, FAREEGEEN_STATUS_OPTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { getAggregateCount } from '@/lib/stats';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// Blueprint R04 — নিরাপত্তা cap। এখানে "Alumni" নির্ধারণ হয় client-side filter
// দিয়ে (fareegeenStatus field আছে কিনা) — Firestore aggregation দিয়ে ঠিক এই
// filter replicate করা যায় না, তাই broader 'inactive' status-এর aggregate
// count-কে upper-bound সংকেত হিসেবে ব্যবহার করা হয়েছে (নির্ভুল Alumni সংখ্যা না,
// কিন্তু cap ছাড়িয়ে গেলে সতর্ক করার জন্য যথেষ্ট)।
const SAFETY_CAP = 1000;

interface AlumniStudent {
  id: string;
  nameBangla: string;
  name: string;
  studentId: string;
  fatherName?: string;
  mobile?: string;
  fareegeenStatus?: string;
  fareegeenDate?: { toDate?: () => Date } | null;
  currentClassName?: string;
  akhlaqRating?: number;
}

const STATUS_COLOR: Record<string, string> = {
  higher_education: 'bg-blue-100 text-blue-700',
  job:              'bg-green-100 text-green-700',
  business:         'bg-yellow-100 text-yellow-700',
  teaching:         'bg-purple-100 text-purple-700',
  unemployed:       'bg-red-100 text-red-700',
  unknown:          'bg-gray-100 text-gray-600',
};

function alumniExcelColumns(
  t: (k: string) => string,
  getYear: (s: AlumniStudent) => string,
  getStatusLabel: (v?: string) => string,
): ExportColumn<AlumniStudent>[] {
  return [
    { header: t('pages.alumni-status.colName'), accessor: r => r.nameBangla || r.name },
    { header: t('pages.alumni-status.colId'), accessor: r => r.studentId },
    { header: t('pages.alumni-status.colFatherName'), accessor: r => r.fatherName || '—' },
    { header: t('pages.alumni-status.colMobile'), accessor: r => r.mobile || '—' },
    { header: t('pages.alumni-status.colLastClass'), accessor: r => r.currentClassName || '—' },
    { header: t('pages.alumni-status.colCurrentStatus'), accessor: r => getStatusLabel(r.fareegeenStatus) },
    { header: t('pages.alumni-status.colFareegeenYear'), accessor: r => getYear(r) || '—' },
  ];
}

export default function AlumniStatusReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [alumni, setAlumni] = useState<AlumniStudent[]>([]);
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const [inactiveScanCount, setInactiveScanCount] = useState<number | null>(null);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      // Blueprint R05: Alumni = ছাত্র যারা ফারেগ হয়ে গেছেন।
      // Ground truth (promotion.service.ts §4): fareegeen হলে status → 'inactive'
      // এবং fareegeenStatus field সেট হয় — status: 'fareegeen' কখনো লেখা হয় না।
      const [snap, setSnap, inactiveTotal] = await Promise.all([
        getDocs(query(
          collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'inactive'),
          limit(SAFETY_CAP)
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS),
          where('madrasahId', '==', userData.madrasahId),
        )),
        getAggregateCount(db, COLLECTIONS.STUDENTS, userData.madrasahId, [where('status', '==', 'inactive')], false),
      ]);
      // ক্লায়েন্ট-সাইডে fareegeenStatus আছে এমন রেকর্ডই Alumni — শুধু inactive
      // হওয়া (যেমন discharge) সবাই Alumni নয়।
      const data = snap.docs
        .map(d => ({ id: d.id, ...d.data() }) as AlumniStudent)
        .filter(s => !!s.fareegeenStatus);
      setAlumni(data);
      setInactiveScanCount(inactiveTotal);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const getYear = (s: AlumniStudent) => {
    const d = s.fareegeenDate?.toDate?.();
    return d ? String(d.getFullYear()) : '';
  };

  const years = Array.from(new Set(alumni.map(getYear).filter(Boolean))).sort((a, b) => b.localeCompare(a));

  const filtered = alumni.filter(s => {
    const matchSearch = !search ||
      (s.nameBangla || '').toLowerCase().includes(search.toLowerCase()) ||
      (s.studentId || '').toLowerCase().includes(search.toLowerCase());
    const matchStatus = !filterStatus || s.fareegeenStatus === filterStatus;
    const matchYear = !filterYear || getYear(s) === filterYear;
    return matchSearch && matchStatus && matchYear;
  });

  const getStatusLabel = (val?: string) => FAREEGEEN_STATUS_OPTIONS.find(o => o.value === val)?.labelBn || t('pages.alumni-status.unknownStatus');

  const statsByStatus = FAREEGEEN_STATUS_OPTIONS.map(opt => ({
    ...opt,
    count: alumni.filter(s => s.fareegeenStatus === opt.value).length,
  }));

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.alumni-status.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.alumni-status.subtitle')}</p>
          </div>
          <div className="ml-auto print:hidden">
            <ReportExportBar
              printableElementId="printable-alumni-status"
              filename="alumni-status-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={alumniExcelColumns(t, getYear, getStatusLabel)}
            />
          </div>
        </div>

        {/* Cap Warning — 'inactive' status scan cap-এ পৌঁছালে (Alumni সংখ্যা কম দেখাতে পারে) */}
        {inactiveScanCount !== null && inactiveScanCount >= SAFETY_CAP && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg px-3 py-2 print:hidden">
            <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{t('pages.alumni-status.capWarning')}</span>
          </div>
        )}

        {/* Status breakdown */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {statsByStatus.map(s => (
            <div key={s.value}
              onClick={() => setFilterStatus(filterStatus === s.value ? '' : s.value)}
              className={`bg-white rounded-xl border p-3 text-center cursor-pointer transition-all
                ${filterStatus === s.value ? 'border-[#1B4F72] ring-2 ring-[#1B4F72]/20' : 'border-gray-200 hover:border-gray-300'}`}
            >
              <p className="text-xl font-bold text-gray-900">{s.count}</p>
              <p className="text-xs text-gray-500 mt-0.5">{s.labelBn}</p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.alumni-status.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
            />
          </div>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
          >
            <option value="">{t('pages.alumni-status.allStatuses')}</option>
            {FAREEGEEN_STATUS_OPTIONS.map(o => (
              <option key={o.value} value={o.value}>{o.labelBn}</option>
            ))}
          </select>
          {years.length > 0 && (
            <select
              value={filterYear}
              onChange={e => setFilterYear(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            >
              <option value="">{t('pages.alumni-status.allYears')}</option>
              {years.map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          )}
        </div>

        {/* Table */}
        {fetching ? (
          <div className="space-y-2">
            <SkeletonList count={3} height="h-12" rounded="rounded-lg" />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={Users} title={t('noRecords')} />
        ) : (
          <div id="printable-alumni-status" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colId')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colFatherName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colMobile')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colLastClass')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colCurrentStatus')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.alumni-status.colFareegeenYear')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((s, i) => (
                  <tr key={s.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{s.nameBangla || s.name}</td>
                    <td className="px-4 py-3 text-gray-500 font-mono text-xs">{s.studentId}</td>
                    <td className="px-4 py-3 text-gray-600">{s.fatherName || '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{s.mobile || '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{s.currentClassName || '—'}</td>
                    <td className="px-4 py-3">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLOR[s.fareegeenStatus || 'unknown'] || 'bg-gray-100 text-gray-600'}`}>
                        {getStatusLabel(s.fareegeenStatus)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-600">{getYear(s) || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t border-gray-100">
              {t('pages.alumni-status.totalAlumni', { count: filtered.length })}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
