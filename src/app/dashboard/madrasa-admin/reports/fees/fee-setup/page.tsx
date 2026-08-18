'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, FileWarning } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface FeeStructureDoc {
  id: string;
  classId?: string;
  className?: string;
  feeType?: string;     // 'admission' | 'monthly' | 'exam' | 'boarding' | ...
  feeTypeLabel?: string;
  amount?: number;
  frequency?: string;   // 'monthly' | 'yearly' | 'one_time'
  academicYearId?: string;
  status: string;
}

interface ClassDoc {
  id: string;
  name: string;
  nameBn?: string;
  nameBangla?: string;
}

const FREQUENCY_KEY: Record<string, string> = {
  monthly: 'freqMonthly', yearly: 'freqYearly', one_time: 'freqOneTime',
};

function feeSetupExcelColumns(classes: Record<string, string>, t: (k: string) => string): ExportColumn<FeeStructureDoc>[] {
  return [
    { header: t('pages.fee-setup.colClass'), accessor: r => classes[r.classId || ''] || r.classId || '—' },
    { header: t('pages.fee-setup.colFeeType'), accessor: r => r.feeTypeLabel || r.feeType || '—' },
    { header: t('pages.fee-setup.colFrequency'), accessor: r => t(`pages.fee-setup.${FREQUENCY_KEY[r.frequency || '']}`) || r.frequency || '—' },
    { header: t('pages.fee-setup.colAmount'), accessor: r => r.amount || 0 },
  ];
}

export default function FeeSetupReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [rows, setRows] = useState<FeeStructureDoc[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(true);
  const [filterClass, setFilterClass] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      // Blueprint M11/R22 — T39 fee_structures থেকে — Hardcode নিষিদ্ধ
      const [feeSnap, classSnap, setSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.FEE_STRUCTURES),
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
      classSnap.docs.forEach(d => {
        const data = d.data() as ClassDoc;
        classMap[d.id] = data.nameBangla || data.nameBn || data.name || d.id;
      });
      setClasses(classMap);
      setRows(feeSnap.docs.map(d => ({ id: d.id, ...d.data() }) as FeeStructureDoc));
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = rows.filter(r => !filterClass || r.classId === filterClass);

  // Group by class for the printed layout
  const byClass: Record<string, FeeStructureDoc[]> = {};
  filtered.forEach(r => {
    const key = r.classId || 'unknown';
    if (!byClass[key]) byClass[key] = [];
    byClass[key].push(r);
  });

  const classOrder = Object.keys(byClass).sort((a, b) =>
    (classes[a] || a).localeCompare(classes[b] || b, 'bn')
  );

  const monthlyTotalByClass = (classId: string) =>
    byClass[classId]
      .filter(r => r.frequency === 'monthly' || r.feeType === 'monthly')
      .reduce((s, r) => s + (r.amount || 0), 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.fee-setup.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.fee-setup.subtitle')}</p>
          </div>
          {filtered.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-fee-setup"
                filename="fee-setup-report"
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={filtered}
                columns={feeSetupExcelColumns(classes, t)}
              />
            </div>
          )}
        </div>

        {/* Filter */}
        {rows.length > 0 && (
          <div className="flex flex-wrap gap-3 print:hidden">
            <select
              value={filterClass}
              onChange={e => setFilterClass(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm"
            >
              <option value="">{t('allClasses')}</option>
              {classOrder.map(cid => <option key={cid} value={cid}>{classes[cid] || cid}</option>)}
            </select>
          </div>
        )}

        {fetching ? (
          <div className="space-y-2">
            <SkeletonList count={3} height="h-12" rounded="rounded-lg" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={FileWarning}
            title={t('pages.fee-setup.emptyTitle')}
            description={t('pages.fee-setup.emptyDesc')}
          />
        ) : (
          <div id="printable-fee-setup" className="space-y-6">
            {classOrder.map(cid => (
              <div key={cid} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                <div className="px-4 py-3 bg-gray-50 border-b border-gray-200 flex items-center justify-between">
                  <h3 className="font-semibold text-gray-900">{classes[cid] || cid}</h3>
                  <span className="text-xs text-gray-500">
                    {t('pages.fee-setup.monthlyTotal')}: <span className="font-semibold text-gray-800">৳{monthlyTotalByClass(cid).toLocaleString()}</span>
                  </span>
                </div>
                <div className="table-wrapper">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50/50 text-gray-600 text-xs border-b">
                        <th className="px-4 py-2 text-left sticky left-0 z-10 bg-gray-50">{t('pages.fee-setup.colFeeType')}</th>
                        <th className="px-4 py-2 text-left">{t('pages.fee-setup.colFrequency')}</th>
                        <th className="px-4 py-2 text-right">{t('pages.fee-setup.colAmount')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {byClass[cid].map(r => (
                        <tr key={r.id} className="hover:bg-gray-50 group">
                          <td className="px-4 py-2.5 font-medium text-gray-800 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{r.feeTypeLabel || r.feeType || '—'}</td>
                          <td className="px-4 py-2.5 text-gray-600">{r.frequency && FREQUENCY_KEY[r.frequency] ? t(`pages.fee-setup.${FREQUENCY_KEY[r.frequency]}`) : (r.frequency || '—')}</td>
                          <td className="px-4 py-2.5 text-right font-semibold text-gray-900">৳{(r.amount || 0).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
