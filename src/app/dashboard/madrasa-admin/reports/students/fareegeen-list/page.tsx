'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, GraduationCap, AlertTriangle } from 'lucide-react';
import { COLLECTIONS, FAREEGEEN_STATUS_OPTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { getAggregateCount } from '@/lib/stats';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// Blueprint R04 — নিরাপত্তা cap (inactive-students report-এর মতো একই কারণে —
// Search client-side substring match, তাই পুরো dataset প্রয়োজন, কিন্তু বছরের
// পর বছর জমতে থাকা রোধে একটা reasonable সীমা রাখা হয়েছে)
const SAFETY_CAP = 1000;

interface Student {
  id: string;
  nameBangla: string;
  name: string;
  studentId: string;
  farageenStatus?: string;
  farageenYear?: string;
  fatherName?: string;
  mobile?: string;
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

function fareegeenExcelColumns(getStatusLabel: (v?: string) => string, t: (k: string) => string): ExportColumn<Student>[] {
  return [
    { header: t('pages.fareegeen-list.colName'), accessor: r => r.nameBangla || r.name },
    { header: 'ID', accessor: r => r.studentId },
    { header: t('pages.fareegeen-list.colFather'), accessor: r => r.fatherName || '—' },
    { header: t('pages.fareegeen-list.colMobile'), accessor: r => r.mobile || '—' },
    { header: t('pages.fareegeen-list.colCurrentStatus'), accessor: r => getStatusLabel(r.farageenStatus) },
    { header: t('pages.fareegeen-list.colFareegeenYear'), accessor: r => r.farageenYear || '—' },
  ];
}

export default function FarageenListReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const [trueTotal, setTrueTotal] = useState<number | null>(null);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [snap, setSnap, totalCount] = await Promise.all([
        getDocs(query(
          collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'fareegeen'),
          limit(SAFETY_CAP)
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS),
          where('madrasahId', '==', userData.madrasahId),
        )),
        getAggregateCount(db, COLLECTIONS.STUDENTS, userData.madrasahId, [where('status', '==', 'fareegeen')], false),
      ]);
      setStudents(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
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
    const matchStatus = !filterStatus || s.farageenStatus === filterStatus;
    return matchSearch && matchStatus;
  });

  const getStatusLabel = (val?: string) => FAREEGEEN_STATUS_OPTIONS.find(o => o.value === val)?.labelBn || t('pages.fareegeen-list.unknownStatus');

  // Stats by status
  const statsByStatus = FAREEGEEN_STATUS_OPTIONS.map(opt => ({
    ...opt,
    count: students.filter(s => s.farageenStatus === opt.value).length,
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
            <h1 className="text-xl font-bold text-gray-900">{t('pages.fareegeen-list.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.fareegeen-list.subtitle')}</p>
          </div>
          <div className="ml-auto print:hidden">
            <ReportExportBar
              printableElementId="printable-fareegeen-list"
              filename="fareegeen-list-report"
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={fareegeenExcelColumns(getStatusLabel, t)}
            />
          </div>
        </div>

        {/* Cap Warning — যদি সংগৃহীত রেকর্ড সংখ্যা প্রকৃত মোট থেকে কম হয় */}
        {trueTotal !== null && trueTotal > students.length && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg px-3 py-2 print:hidden">
            <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{t('pages.fareegeen-list.capWarning', { shown: students.length, total: trueTotal })}</span>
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
              placeholder={t('pages.fareegeen-list.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
            />
          </div>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
          >
            <option value="">{t('pages.fareegeen-list.allStatuses')}</option>
            {FAREEGEEN_STATUS_OPTIONS.map(o => (
              <option key={o.value} value={o.value}>{o.labelBn}</option>
            ))}
          </select>
        </div>

        {/* Table */}
        {fetching ? (
          <div className="space-y-2">
            <SkeletonList count={3} height="h-12" rounded="rounded-lg" />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={GraduationCap} title={t('noRecords')} />
        ) : (
          <div id="printable-fareegeen-list" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.fareegeen-list.colName')}</th>
                  <th className="px-4 py-3 text-left">ID</th>
                  <th className="px-4 py-3 text-left">{t('pages.fareegeen-list.colFather')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.fareegeen-list.colMobile')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.fareegeen-list.colCurrentStatus')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.fareegeen-list.colFareegeenYear')}</th>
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
                    <td className="px-4 py-3">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${STATUS_COLOR[s.farageenStatus || 'unknown'] || 'bg-gray-100 text-gray-600'}`}>
                        {getStatusLabel(s.farageenStatus)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-gray-600">{s.farageenYear || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t border-gray-100">
              {t('pages.fareegeen-list.totalCount', { count: filtered.length })}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
