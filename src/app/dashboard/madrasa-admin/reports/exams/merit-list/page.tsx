'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';
import { Trophy } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

interface Result {
  studentId: string;
  studentName: string;
  examId: string;
  obtainedMarks: number;
  totalMarks: number;
  percentage: number;
  grade: string;
  gradeBangla: string;
  subjectName?: string;
}

interface Exam {
  id: string;
  nameBangla?: string;
  name: string;
  className?: string;
}

const GRADE_COLOR: Record<string, string> = {
  'A+': 'bg-green-100 text-green-700',
  'A':  'bg-blue-100 text-blue-700',
  'B':  'bg-yellow-100 text-yellow-700',
  'C':  'bg-orange-100 text-orange-700',
  'F':  'bg-red-100 text-red-700',
};

type MeritEntry = {
  rank: number; studentId: string; name: string;
  total: number; obtained: number; percentage: number; grade: string; gradeBangla: string;
};

function meritListExcelColumns(t: (k: string) => string): ExportColumn<MeritEntry>[] {
  return [
    { header: t('pages.merit-list.colRank'), accessor: r => r.grade === 'F' ? t('pages.merit-list.failedShort') : r.rank },
    { header: t('pages.merit-list.colStudentName'), accessor: r => r.name },
    { header: t('pages.merit-list.colObtained'), accessor: r => r.obtained },
    { header: t('pages.merit-list.colTotal'), accessor: r => r.total },
    { header: t('pages.merit-list.colPercentage'), accessor: r => r.percentage },
    { header: t('pages.merit-list.colGrade'), accessor: r => r.grade },
    { header: t('pages.merit-list.colBanglaGrade'), accessor: r => r.gradeBangla },
  ];
}

export default function MeritListReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [meritList, setMeritList] = useState<Array<{
    rank: number; studentId: string; name: string;
    total: number; obtained: number; percentage: number; grade: string; gradeBangla: string;
  }>>([]);
  const [fetching, setFetching] = useState(true);
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    Promise.all([
      getDocs(query(collection(db, 'exams'),
        where('madrasahId', '==', userData.madrasahId),
        where('examStatus', '==', 'completed'),
        where('status', '==', 'active')
      )),
      getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
    ]).then(([examSnap, setSnap]) => {
      setExams(examSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Exam[]);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    });
  }, [userData?.madrasahId]);

  const fetchMerit = useCallback(async () => {
    if (!selectedExam || !userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(
        collection(db, 'student_results'),
        where('madrasahId', '==', userData.madrasahId),
        where('examId', '==', selectedExam),
        where('status', '==', 'active'),
      ));
      const results = snap.docs.map(d => d.data() as Result);

      // Group by student, sum marks
      const byStudent: Record<string, { name: string; obtained: number; total: number; grades: string[] }> = {};
      results.forEach(r => {
        if (!byStudent[r.studentId]) byStudent[r.studentId] = { name: r.studentName, obtained: 0, total: 0, grades: [] };
        byStudent[r.studentId].obtained += r.obtainedMarks;
        byStudent[r.studentId].total += r.totalMarks;
        byStudent[r.studentId].grades.push(r.grade);
      });

      // Calculate percentage and determine overall grade
      const gradeFor = (pct: number) => {
        if (pct >= 80) return { grade: 'A+', gradeBangla: t('pages.merit-list.gradeAPlus') };
        if (pct >= 65) return { grade: 'A', gradeBangla: t('pages.merit-list.gradeA') };
        if (pct >= 50) return { grade: 'B', gradeBangla: t('pages.merit-list.gradeB') };
        if (pct >= 35) return { grade: 'C', gradeBangla: t('pages.merit-list.gradeC') };
        return { grade: 'F', gradeBangla: t('pages.merit-list.gradeF') };
      };

      const list = Object.entries(byStudent)
        .map(([sid, data]) => {
          const pct = data.total > 0 ? Math.round((data.obtained / data.total) * 100) : 0;
          const { grade, gradeBangla } = gradeFor(pct);
          return { studentId: sid, name: data.name, obtained: data.obtained, total: data.total, percentage: pct, grade, gradeBangla };
        })
        .filter(s => s.grade !== 'F') // নিচে দেখাবে, sort করবে
        .sort((a, b) => b.percentage - a.percentage)
        .map((s, i) => ({ ...s, rank: i + 1 }));

      // Failed students add at end
      const failed = Object.entries(byStudent)
        .map(([sid, data]) => {
          const pct = data.total > 0 ? Math.round((data.obtained / data.total) * 100) : 0;
          const { grade, gradeBangla } = gradeFor(pct);
          return { studentId: sid, name: data.name, obtained: data.obtained, total: data.total, percentage: pct, grade, gradeBangla };
        })
        .filter(s => s.grade === 'F')
        .map(s => ({ ...s, rank: 0 }));

      setMeritList([...list, ...failed]);
    } finally { setFetching(false); }
  }, [selectedExam, userData?.madrasahId, t]);

  useEffect(() => { fetchMerit(); }, [fetchMerit]);

  const exam = exams.find(e => e.id === selectedExam);
  const passed = meritList.filter(s => s.grade !== 'F').length;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.merit-list.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.merit-list.subtitle')}</p>
          </div>
          {selectedExam && meritList.length > 0 && (
            <ReportExportBar
              printableElementId="printable-merit-list"
              filename={`merit-list-${selectedExam}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={meritList}
              columns={meritListExcelColumns(t)}
            />
          )}
        </div>

        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 no-print">
          <label className="block text-sm font-medium text-gray-700 mb-2">{t('pages.merit-list.selectExamLabel')}</label>
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)}
            className="w-full max-w-sm border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
            <option value="">{t('pages.merit-list.selectExamOption')}</option>
            {exams.map(e => <option key={e.id} value={e.id}>{e.nameBangla || e.name} {e.className ? `(${e.className})` : ''}</option>)}
          </select>
        </div>

        {selectedExam && !fetching && meritList.length > 0 && (
          <>
            <div className="hidden print-header text-center mb-4">
              <h2 className="text-xl font-bold">{t('pages.merit-list.brandFallback')}</h2>
              <p>{t('pages.merit-list.printSubtitle', { exam: exam?.nameBangla || exam?.name || '' })}</p>
            </div>

            {/* Top 3 Banner */}
            {meritList.length >= 1 && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {meritList.slice(0, 3).map((s, i) => (
                  <div key={s.studentId} className={`rounded-xl p-4 text-center border-2 ${
                    i === 0 ? 'border-yellow-400 bg-yellow-50' :
                    i === 1 ? 'border-gray-300 bg-gray-50' :
                    'border-orange-300 bg-orange-50'
                  }`}>
                    <Trophy size={20} className={`mx-auto mb-1 ${i === 0 ? 'text-yellow-500' : i === 1 ? 'text-gray-400' : 'text-orange-400'}`} />
                    <p className="font-bold text-gray-900">{s.name}</p>
                    <p className="text-lg font-bold mt-1">{s.percentage}%</p>
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${GRADE_COLOR[s.grade]}`}>{s.grade}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Stats */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white rounded-xl p-3 border text-center">
                <p className="text-xl font-bold text-gray-900">{meritList.length}</p>
                <p className="text-xs text-gray-500">{t('pages.merit-list.statTotalStudents')}</p>
              </div>
              <div className="bg-white rounded-xl p-3 border border-green-200 text-center">
                <p className="text-xl font-bold text-green-700">{passed}</p>
                <p className="text-xs text-gray-500">{t('pages.merit-list.statPassed')}</p>
              </div>
              <div className="bg-white rounded-xl p-3 border border-red-200 text-center">
                <p className="text-xl font-bold text-red-600">{meritList.length - passed}</p>
                <p className="text-xs text-gray-500">{t('pages.merit-list.statFailed')}</p>
              </div>
              <div className="bg-white rounded-xl p-3 border border-blue-200 text-center">
                <p className="text-xl font-bold text-blue-700">
                  {meritList.length > 0 ? Math.round((passed / meritList.length) * 100) : 0}%
                </p>
                <p className="text-xs text-gray-500">{t('pages.merit-list.statPassRate')}</p>
              </div>
            </div>
          </>
        )}

        <div id="printable-merit-list" className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {fetching ? (
            <div className="p-4"><SkeletonList count={6} height="h-10" rounded="rounded-lg" /></div>
          ) : !selectedExam ? (
            <EmptyState title={t('pages.merit-list.selectExamLabel')} />
          ) : meritList.length === 0 ? (
            <EmptyState title={t('noRecords')} />
          ) : (
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-center px-4 py-3 font-semibold text-gray-700 w-16 sticky left-0 z-10 bg-gray-50">{t('pages.merit-list.tableColRank')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('pages.merit-list.tableColStudentName')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.merit-list.tableColObtained')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('pages.merit-list.tableColTotal')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">%</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('pages.merit-list.tableColGrade')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('pages.merit-list.tableColBangla')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {meritList.map((s, i) => (
                    <tr key={s.studentId} className={`hover:bg-gray-50 group ${s.grade === 'F' ? 'bg-red-50/20' : i < 3 ? 'bg-yellow-50/30' : ''}`}>
                      <td className={`px-4 py-2.5 text-center sticky left-0 z-10 group-hover:bg-gray-50 ${s.grade === 'F' ? 'bg-red-50' : i < 3 ? 'bg-yellow-50' : 'bg-white'}`}>
                        {s.grade === 'F' ? (
                          <span className="text-xs text-red-500 font-medium">{t('pages.merit-list.failedShort')}</span>
                        ) : (
                          <span className={`text-sm font-bold ${i === 0 ? 'text-yellow-600' : i === 1 ? 'text-gray-500' : i === 2 ? 'text-orange-500' : 'text-gray-700'}`}>
                            {s.rank}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-2.5 font-medium text-gray-900">{s.name}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{s.obtained}</td>
                      <td className="px-4 py-2.5 text-right text-gray-500 hidden sm:table-cell">{s.total}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{s.percentage}%</td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${GRADE_COLOR[s.grade] || 'bg-gray-100 text-gray-600'}`}>
                          {s.grade}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-gray-600 hidden md:table-cell">{s.gradeBangla}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
