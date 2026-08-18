'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface ClassStat {
  classId: string;
  className: string;
  total: number;
  passed: number;
  failed: number;
  aPlus: number;
  a: number;
  b: number;
  c: number;
  avgPercentage: number;
}

function classSummaryExcelColumns(t: (k: string) => string): ExportColumn<ClassStat>[] {
  return [
    { header: t('pages.class-summary.colClass'), accessor: r => r.className },
    { header: t('pages.class-summary.colTotal'), accessor: r => r.total },
    { header: t('pages.class-summary.colPassed'), accessor: r => r.passed },
    { header: t('pages.class-summary.colFailed'), accessor: r => r.failed },
    { header: t('pages.class-summary.colPassPct'), accessor: r => r.total > 0 ? Math.round((r.passed / r.total) * 100) : 0 },
    { header: 'A+', accessor: r => r.aPlus },
    { header: 'A', accessor: r => r.a },
    { header: 'B', accessor: r => r.b },
    { header: 'C', accessor: r => r.c },
    { header: t('pages.class-summary.colAvgPct'), accessor: r => r.avgPercentage },
  ];
}

export default function ClassSummaryReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [stats, setStats] = useState<ClassStat[]>([]);
  const [exams, setExams] = useState<Array<{ id: string; name: string; nameBangla?: string }>>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [fetching, setFetching] = useState(true);
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    Promise.all([
      getDocs(query(collection(db, COLLECTIONS.EXAMS),
        where('madrasahId', '==', userData.madrasahId),
        where('status', '==', 'active'),
      )),
      getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
    ]).then(([examSnap, setSnap]) => {
      setExams(examSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string }>);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    });
  }, [userData?.madrasahId]);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId || !selectedExam) return;
    try {
      const [resSnap, classSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENT_RESULTS),
          where('madrasahId', '==', userData.madrasahId),
          where('examId', '==', selectedExam),
          where('status', '==', 'published'),
        )),
        getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
      ]);

      const classMap: Record<string, string> = {};
      classSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name: string };
        classMap[d.id] = data.nameBangla || data.name;
      });

      // Tally per class
      const tally: Record<string, { className: string; total: number; passed: number; failed: number; aPlus: number; a: number; b: number; c: number; sumPct: number }> = {};

      resSnap.docs.forEach(d => {
        const data = d.data() as { classId?: string; grade?: string; percentage?: number; status?: string };
        const cid = data.classId || 'unknown';
        if (!tally[cid]) tally[cid] = {
          className: classMap[cid] || cid,
          total: 0, passed: 0, failed: 0,
          aPlus: 0, a: 0, b: 0, c: 0, sumPct: 0,
        };
        tally[cid].total++;
        tally[cid].sumPct += data.percentage || 0;
        if (data.grade === 'F') tally[cid].failed++;
        else {
          tally[cid].passed++;
          if (data.grade === 'A+') tally[cid].aPlus++;
          else if (data.grade === 'A') tally[cid].a++;
          else if (data.grade === 'B') tally[cid].b++;
          else if (data.grade === 'C') tally[cid].c++;
        }
      });

      const result: ClassStat[] = Object.entries(tally).map(([cid, t]) => ({
        classId: cid,
        className: t.className,
        total: t.total,
        passed: t.passed,
        failed: t.failed,
        aPlus: t.aPlus,
        a: t.a,
        b: t.b,
        c: t.c,
        avgPercentage: t.total > 0 ? Math.round(t.sumPct / t.total) : 0,
      }));

      result.sort((a, b) => b.avgPercentage - a.avgPercentage);
      setStats(result);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedExam]);

  useEffect(() => { if (selectedExam) fetchData(); }, [fetchData, selectedExam]);

  const exam = exams.find(e => e.id === selectedExam);
  const totals = stats.reduce((acc, s) => ({
    total: acc.total + s.total, passed: acc.passed + s.passed, failed: acc.failed + s.failed,
    aPlus: acc.aPlus + s.aPlus, a: acc.a + s.a, b: acc.b + s.b, c: acc.c + s.c,
  }), { total: 0, passed: 0, failed: 0, aPlus: 0, a: 0, b: 0, c: 0 });

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.class-summary.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.class-summary.subtitle')}</p>
          </div>
          {stats.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-class-summary"
                filename={`class-summary-${selectedExam}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={stats}
                columns={classSummaryExcelColumns(t)}
              />
            </div>
          )}
        </div>

        <div className="flex gap-3 print:hidden">
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex-1 max-w-xs">
            <option value="">{t('pages.class-summary.selectExam')}</option>
            {exams.map(e => <option key={e.id} value={e.id}>{e.nameBangla || e.name}</option>)}
          </select>
        </div>

        {fetching ? (
          <SkeletonList count={3} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : !selectedExam ? (
          <div className="text-center py-12 text-gray-500">{t('pages.class-summary.promptSelect')}</div>
        ) : stats.length === 0 ? (
          <EmptyState title={t('pages.class-summary.noPublished')} />
        ) : (
          <>
            {exam && <h2 className="text-base font-semibold text-gray-700">{exam.nameBangla || exam.name} — {t('pages.class-summary.resultSummarySuffix')}</h2>}

            {/* Grade distribution cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              {[
                { label: t('pages.class-summary.gradeAPlus'), count: totals.aPlus, color: 'border-green-300 bg-green-50 text-green-700' },
                { label: t('pages.class-summary.gradeA'),  count: totals.a,    color: 'border-blue-300 bg-blue-50 text-blue-700' },
                { label: t('pages.class-summary.gradeB'),  count: totals.b,    color: 'border-yellow-300 bg-yellow-50 text-yellow-700' },
                { label: t('pages.class-summary.gradeF'),    count: totals.failed, color: 'border-red-300 bg-red-50 text-red-700' },
              ].map(item => (
                <div key={item.label} className={`rounded-xl border p-4 text-center ${item.color}`}>
                  <p className="text-2xl font-bold">{item.count}</p>
                  <p className="text-xs mt-0.5">{item.label}</p>
                </div>
              ))}
            </div>

            <div id="printable-class-summary" className="bg-white rounded-xl border border-gray-200 table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                    <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">{t('pages.class-summary.colClass')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.class-summary.colTotal')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.class-summary.colPassed')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.class-summary.colFailed')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.class-summary.colPassPct')}</th>
                    <th className="px-4 py-3 text-right">A+</th>
                    <th className="px-4 py-3 text-right">A</th>
                    <th className="px-4 py-3 text-right">B</th>
                    <th className="px-4 py-3 text-right">C</th>
                    <th className="px-4 py-3 text-center">{t('pages.class-summary.colAvgPct')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {stats.map(s => (
                    <tr key={s.classId} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{s.className}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{s.total}</td>
                      <td className="px-4 py-3 text-right text-green-700 font-medium">{s.passed}</td>
                      <td className="px-4 py-3 text-right text-red-600">{s.failed}</td>
                      <td className="px-4 py-3 text-right">
                        <span className={`text-xs font-medium px-2 py-0.5 rounded-full
                          ${s.total > 0 && (s.passed / s.total * 100) >= 75 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                          {s.total > 0 ? Math.round(s.passed / s.total * 100) : 0}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right text-green-700">{s.aPlus}</td>
                      <td className="px-4 py-3 text-right text-blue-700">{s.a}</td>
                      <td className="px-4 py-3 text-right text-yellow-700">{s.b}</td>
                      <td className="px-4 py-3 text-right text-orange-600">{s.c}</td>
                      <td className="px-4 py-3 text-center font-medium text-gray-700">{s.avgPercentage}%</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200 text-sm">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50">{t('pages.class-summary.colTotal')}</td>
                    <td className="px-4 py-3 text-right">{totals.total}</td>
                    <td className="px-4 py-3 text-right text-green-700">{totals.passed}</td>
                    <td className="px-4 py-3 text-right text-red-600">{totals.failed}</td>
                    <td className="px-4 py-3 text-right">
                      {totals.total > 0 ? Math.round(totals.passed / totals.total * 100) : 0}%
                    </td>
                    <td className="px-4 py-3 text-right text-green-700">{totals.aPlus}</td>
                    <td className="px-4 py-3 text-right text-blue-700">{totals.a}</td>
                    <td className="px-4 py-3 text-right text-yellow-700">{totals.b}</td>
                    <td className="px-4 py-3 text-right text-orange-600">{totals.c}</td>
                    <td className="px-4 py-3 text-center">—</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
