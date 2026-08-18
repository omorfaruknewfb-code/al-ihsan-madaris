'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';

import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

interface Result {
  id?: string;
  examId: string;
  examName?: string;
  studentId: string;
  studentName: string;
  subjectName?: string;
  obtainedMarks: number;
  totalMarks: number;
  percentage: number;
  grade: string;
  gradeBangla: string;
  resultStatus: string;
}

interface Exam {
  id: string;
  nameBangla?: string;
  name: string;
  className?: string;
  classId?: string;
}

// Blueprint §8.7 Grade System
const GRADE_COLOR: Record<string, string> = {
  'A+': 'bg-green-100 text-green-700',
  'A':  'bg-blue-100 text-blue-700',
  'B':  'bg-yellow-100 text-yellow-700',
  'C':  'bg-orange-100 text-orange-700',
  'F':  'bg-red-100 text-red-700',
};

function resultSheetExcelColumns(t: (k: string) => string): ExportColumn<Result>[] {
  return [
    { header: t('pages.result-sheet.colStudentName'), accessor: r => r.studentName },
    { header: t('pages.result-sheet.colSubject'), accessor: r => r.subjectName || '—' },
    { header: t('pages.result-sheet.colObtained'), accessor: r => r.obtainedMarks },
    { header: t('pages.result-sheet.colTotal'), accessor: r => r.totalMarks },
    { header: t('pages.result-sheet.colPercentage'), accessor: r => r.percentage },
    { header: t('pages.result-sheet.colGrade'), accessor: r => r.grade },
    { header: t('pages.result-sheet.colBanglaGrade'), accessor: r => r.gradeBangla },
  ];
}

export default function ResultSheetReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState('');
  const [results, setResults] = useState<Result[]>([]);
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

  const fetchResults = useCallback(async () => {
    if (!selectedExam || !userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(
        collection(db, 'student_results'),
        where('madrasahId', '==', userData.madrasahId),
        where('examId', '==', selectedExam),
        where('status', '==', 'active'),
      ));
      setResults(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Result[]);
    } finally { setFetching(false); }
  }, [selectedExam, userData?.madrasahId]);

  useEffect(() => { fetchResults(); }, [fetchResults]);

  // Group by studentId for multi-subject view
  const grouped = results.reduce((acc, r) => {
    if (!acc[r.studentId]) acc[r.studentId] = { name: r.studentName, subjects: [] };
    acc[r.studentId].subjects.push(r);
    return acc;
  }, {} as Record<string, { name: string; subjects: Result[] }>);

  const exam = exams.find(e => e.id === selectedExam);

  // Summary stats
  const total = Object.keys(grouped).length;
  const passed = Object.values(grouped).filter(g =>
    g.subjects.every(s => s.grade !== 'F')
  ).length;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.result-sheet.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.result-sheet.subtitle')}</p>
          </div>
          {selectedExam && results.length > 0 && (
            <ReportExportBar
              printableElementId="printable-result-sheet"
              filename={`result-sheet-${selectedExam}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={results}
              columns={resultSheetExcelColumns(t)}
            />
          )}
        </div>

        {/* Exam Selector */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 no-print">
          <label className="block text-sm font-medium text-gray-700 mb-2">{t('pages.result-sheet.selectExamLabel')}</label>
          <select
            value={selectedExam}
            onChange={e => setSelectedExam(e.target.value)}
            className="w-full max-w-sm border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
          >
            <option value="">{t('pages.result-sheet.selectExamOption')}</option>
            {exams.map(e => (
              <option key={e.id} value={e.id}>
                {e.nameBangla || e.name} {e.className ? `(${e.className})` : ''}
              </option>
            ))}
          </select>
          {exams.length === 0 && (
            <p className="text-xs text-gray-400 mt-2">{t('pages.result-sheet.noCompletedExam')}</p>
          )}
        </div>

        {selectedExam && (
          <>
            {/* Print Header */}
            <div className="hidden print-header text-center mb-4">
              <h2 className="text-xl font-bold">{t('pages.result-sheet.brandFallback')}</h2>
              <p className="text-base">{exam?.nameBangla || exam?.name}</p>
              {exam?.className && <p className="text-sm">{t('pages.result-sheet.classLabel', { value: exam.className })}</p>}
            </div>

            {/* Grade Scale Reference */}
            <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
              <p className="text-xs font-semibold text-gray-500 uppercase mb-2">{t('pages.result-sheet.gradeScaleTitle')}</p>
              <div className="flex flex-wrap gap-2">
                {[
                  { g: 'A+', b: t('pages.result-sheet.gradeAPlus'), r: t('pages.result-sheet.rangeAPlus') },
                  { g: 'A',  b: t('pages.result-sheet.gradeA'), r: t('pages.result-sheet.rangeA') },
                  { g: 'B',  b: t('pages.result-sheet.gradeB'), r: t('pages.result-sheet.rangeB') },
                  { g: 'C',  b: t('pages.result-sheet.gradeC'), r: t('pages.result-sheet.rangeC') },
                  { g: 'F',  b: t('pages.result-sheet.gradeF'), r: t('pages.result-sheet.rangeF') },
                ].map(item => (
                  <span key={item.g} className={`text-xs px-3 py-1.5 rounded-lg border font-medium ${GRADE_COLOR[item.g]}`}>
                    {item.g} — {item.b} ({item.r})
                  </span>
                ))}
              </div>
            </div>

            {/* Summary */}
            {!fetching && results.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-white rounded-xl p-3 border border-gray-100 text-center">
                  <p className="text-2xl font-bold text-gray-900">{total}</p>
                  <p className="text-xs text-gray-500">{t('pages.result-sheet.statTotalStudents')}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-green-200 text-center">
                  <p className="text-2xl font-bold text-green-700">{passed}</p>
                  <p className="text-xs text-gray-500">{t('pages.result-sheet.statPassed')}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-red-200 text-center">
                  <p className="text-2xl font-bold text-red-600">{total - passed}</p>
                  <p className="text-xs text-gray-500">{t('pages.result-sheet.statFailed')}</p>
                </div>
                <div className="bg-white rounded-xl p-3 border border-blue-200 text-center">
                  <p className="text-2xl font-bold text-blue-700">
                    {total > 0 ? Math.round((passed / total) * 100) : 0}%
                  </p>
                  <p className="text-xs text-gray-500">{t('pages.result-sheet.statPassRate')}</p>
                </div>
              </div>
            )}

            {/* Result Table */}
            <div id="printable-result-sheet" className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
              {fetching ? (
                <div className="p-4"><SkeletonList count={5} height="h-10" rounded="rounded-lg" /></div>
              ) : results.length === 0 ? (
                <EmptyState title={t('pages.result-sheet.noResults')} />
              ) : (
                <div className="table-wrapper">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-100">
                        <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">#</th>
                        <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('pages.result-sheet.tableColStudentName')}</th>
                        <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('pages.result-sheet.tableColSubject')}</th>
                        <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.result-sheet.tableColObtained')}</th>
                        <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.result-sheet.tableColTotal')}</th>
                        <th className="text-right px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">%</th>
                        <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('pages.result-sheet.tableColGrade')}</th>
                        <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('pages.result-sheet.tableColBangla')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-50">
                      {results.map((r, i) => (
                        <tr key={r.id || i} className={`hover:bg-gray-50 group ${r.grade === 'F' ? 'bg-red-50/30' : ''}`}>
                          <td className={`px-4 py-2.5 text-gray-400 text-xs sticky left-0 z-10 group-hover:bg-gray-50 ${r.grade === 'F' ? 'bg-red-50' : 'bg-white'}`}>{i + 1}</td>
                          <td className="px-4 py-2.5 font-medium text-gray-900">{r.studentName}</td>
                          <td className="px-4 py-2.5 text-gray-600 hidden sm:table-cell">{r.subjectName || '—'}</td>
                          <td className="px-4 py-2.5 text-right font-semibold">{r.obtainedMarks}</td>
                          <td className="px-4 py-2.5 text-right text-gray-500">{r.totalMarks}</td>
                          <td className="px-4 py-2.5 text-right text-gray-600 hidden md:table-cell">{r.percentage}%</td>
                          <td className="px-4 py-2.5 text-center">
                            <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${GRADE_COLOR[r.grade] || 'bg-gray-100 text-gray-600'}`}>
                              {r.grade}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-gray-600 hidden lg:table-cell">{r.gradeBangla}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
