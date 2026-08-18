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
interface ResultDoc {
  examId: string;
  studentId: string;
  classId?: string;
  subjectName?: string;
  obtainedMarks?: number;
  totalMarks?: number;
  grade?: string;
  status?: string;
}

interface SubjectStat {
  subjectName: string;
  total: number;
  passed: number;
  failed: number;
  aPlus: number;
  a: number;
  b: number;
  c: number;
  sumPct: number;
  avgPercentage: number;
  highest: number;
  lowest: number;
}

function subjectResultExcelColumns(t: (k: string) => string): ExportColumn<SubjectStat>[] {
  return [
    { header: t('pages.subject-result.colSubject'), accessor: r => r.subjectName },
    { header: t('pages.subject-result.colTotalStudents'), accessor: r => r.total },
    { header: t('pages.subject-result.colPassed'), accessor: r => r.passed },
    { header: t('pages.subject-result.colFailed'), accessor: r => r.failed },
    { header: t('pages.subject-result.colPassPct'), accessor: r => r.total > 0 ? Math.round((r.passed / r.total) * 100) : 0 },
    { header: 'A+', accessor: r => r.aPlus },
    { header: 'A', accessor: r => r.a },
    { header: 'B', accessor: r => r.b },
    { header: 'C', accessor: r => r.c },
    { header: t('pages.subject-result.colHighest'), accessor: r => r.highest },
    { header: t('pages.subject-result.colLowest'), accessor: r => r.lowest },
    { header: t('pages.subject-result.colAvgPct'), accessor: r => r.avgPercentage },
  ];
}

export default function SubjectResultReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [stats, setStats] = useState<SubjectStat[]>([]);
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
      // Blueprint R16 — বিষয়ভিত্তিক ফলাফল — T17 student_results থেকে (published)
      const resSnap = await getDocs(query(collection(db, COLLECTIONS.STUDENT_RESULTS),
        where('madrasahId', '==', userData.madrasahId),
        where('examId', '==', selectedExam),
        where('status', '==', 'published'),
      ));

      const tally: Record<string, SubjectStat> = {};

      resSnap.docs.forEach(d => {
        const data = d.data() as ResultDoc;
        const subject = data.subjectName || t('pages.subject-result.unknownSubjectFallback');
        const obtained = data.obtainedMarks || 0;
        const total = data.totalMarks || 0;
        const pct = total > 0 ? (obtained / total) * 100 : 0;

        if (!tally[subject]) {
          tally[subject] = {
            subjectName: subject, total: 0, passed: 0, failed: 0,
            aPlus: 0, a: 0, b: 0, c: 0, sumPct: 0, avgPercentage: 0,
            highest: 0, lowest: 100,
          };
        }
        const stat = tally[subject];
        stat.total++;
        stat.sumPct += pct;
        stat.highest = Math.max(stat.highest, pct);
        stat.lowest = Math.min(stat.lowest, pct);

        if (data.grade === 'F') stat.failed++;
        else {
          stat.passed++;
          if (data.grade === 'A+') stat.aPlus++;
          else if (data.grade === 'A') stat.a++;
          else if (data.grade === 'B') stat.b++;
          else if (data.grade === 'C') stat.c++;
        }
      });

      const result = Object.values(tally).map(t => ({
        ...t,
        avgPercentage: t.total > 0 ? Math.round(t.sumPct / t.total) : 0,
        lowest: t.total > 0 ? Math.round(t.lowest) : 0,
        highest: Math.round(t.highest),
      }));

      result.sort((a, b) => b.avgPercentage - a.avgPercentage);
      setStats(result);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedExam, t]);

  useEffect(() => { if (selectedExam) fetchData(); }, [fetchData, selectedExam]);

  const exam = exams.find(e => e.id === selectedExam);
  const grandTotal = stats.reduce((s, t) => s + t.total, 0);
  const grandPassed = stats.reduce((s, t) => s + t.passed, 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.subject-result.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.subject-result.subtitle')}</p>
          </div>
          {stats.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-subject-result"
                filename={`subject-result-${selectedExam}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={stats}
                columns={subjectResultExcelColumns(t)}
              />
            </div>
          )}
        </div>

        <div className="flex gap-3 print:hidden">
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex-1 max-w-xs">
            <option value="">{t('pages.subject-result.selectExam')}</option>
            {exams.map(e => <option key={e.id} value={e.id}>{e.nameBangla || e.name}</option>)}
          </select>
        </div>

        {fetching ? (
          <SkeletonList count={3} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : !selectedExam ? (
          <div className="text-center py-12 text-gray-500">{t('pages.subject-result.promptSelect')}</div>
        ) : stats.length === 0 ? (
          <EmptyState title={t('pages.subject-result.noPublished')} />
        ) : (
          <>
            {exam && <h2 className="text-base font-semibold text-gray-700">{exam.nameBangla || exam.name} — {t('pages.subject-result.analysisSuffix')}</h2>}

            <div id="printable-subject-result" className="bg-white rounded-xl border border-gray-200 table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                    <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">{t('pages.subject-result.colSubject')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.subject-result.colTotalStudents')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.subject-result.colPassed')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.subject-result.colFailed')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.subject-result.colPassPct')}</th>
                    <th className="px-4 py-3 text-right">A+</th>
                    <th className="px-4 py-3 text-right">A</th>
                    <th className="px-4 py-3 text-right">B</th>
                    <th className="px-4 py-3 text-right">C</th>
                    <th className="px-4 py-3 text-center">{t('pages.subject-result.colHighest')}</th>
                    <th className="px-4 py-3 text-center">{t('pages.subject-result.colLowest')}</th>
                    <th className="px-4 py-3 text-center">{t('pages.subject-result.colAvgPct')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {stats.map(s => (
                    <tr key={s.subjectName} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{s.subjectName}</td>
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
                      <td className="px-4 py-3 text-center text-gray-700">{s.highest}%</td>
                      <td className="px-4 py-3 text-center text-gray-700">{s.lowest}%</td>
                      <td className="px-4 py-3 text-center font-semibold text-gray-900">{s.avgPercentage}%</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200 text-sm">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50">{t('pages.subject-result.overallLabel')}</td>
                    <td className="px-4 py-3 text-right">{grandTotal}</td>
                    <td className="px-4 py-3 text-right text-green-700">{grandPassed}</td>
                    <td className="px-4 py-3 text-right text-red-600">{grandTotal - grandPassed}</td>
                    <td className="px-4 py-3 text-right">
                      {grandTotal > 0 ? Math.round(grandPassed / grandTotal * 100) : 0}%
                    </td>
                    <td colSpan={6} className="px-4 py-3"></td>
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
