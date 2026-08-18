'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { Skeleton } from '@/components/ui/Skeleton';

interface Student { id: string; nameBangla: string; name: string; studentId: string; classId?: string; fatherName?: string; }
interface Exam { id: string; name: string; nameBangla?: string; academicYearId?: string; }
interface Result {
  id: string;
  studentId: string;
  examId: string;
  subjects: Array<{ subjectId: string; subjectName: string; marks: number; totalMarks: number; grade: string; gradeBn: string; }>;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  grade: string;
  gradeBn: string;
  position?: number;
  status: string;
}

const GRADE_COLOR: Record<string, string> = {
  'A+': 'text-green-700 bg-green-100',
  'A':  'text-blue-700 bg-blue-100',
  'B':  'text-yellow-700 bg-yellow-100',
  'C':  'text-orange-700 bg-orange-100',
  'F':  'text-red-700 bg-red-100',
};

type MarksheetSubjectRow = { subjectId: string; subjectName: string; marks: number; totalMarks: number; grade: string; gradeBn: string; };

function marksheetExcelColumns(t: (k: string) => string): ExportColumn<MarksheetSubjectRow>[] {
  return [
    { header: t('pages.marksheet.colSubject'), accessor: r => r.subjectName },
    { header: t('pages.marksheet.colFullMarks'), accessor: r => r.totalMarks },
    { header: t('pages.marksheet.colObtained'), accessor: r => r.marks },
    { header: t('pages.marksheet.colGrade'), accessor: r => r.grade },
    { header: t('pages.marksheet.colEvaluation'), accessor: r => r.gradeBn },
  ];
}

export default function MarksheetReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [students, setStudents] = useState<Student[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [result, setResult] = useState<Result | null>(null);
  const [selectedStudent, setSelectedStudent] = useState('');
  const [selectedExam, setSelectedExam] = useState('');
  const [search, setSearch] = useState('');
  // fetching বুলিয়ান state-এর বদলে resultKey দিয়ে derive করা হয় — এতে
  // fetch শুরুর আগে কোনো sync setState দরকার হয় না (react-hooks/set-state-in-effect)
  const [resultKey, setResultKey] = useState('');
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const queryKey = selectedStudent && selectedExam ? `${selectedStudent}::${selectedExam}` : '';
  const fetching = !!queryKey && queryKey !== resultKey;

  useEffect(() => {
    if (!userData?.madrasahId) return;
    Promise.all([
      getDocs(query(collection(db, COLLECTIONS.STUDENTS), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active'))),
      getDocs(query(collection(db, COLLECTIONS.EXAMS), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active'))),
      getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
    ]).then(([sSnap, eSnap, setSnap]) => {
      setStudents(sSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Student[]);
      setExams(eSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Exam[]);
      if (setSnap.docs.length > 0) setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
    }).finally(() => setLoading(false));
  }, [userData?.madrasahId]);

  const fetchResult = useCallback(async () => {
    if (!userData?.madrasahId || !selectedStudent || !selectedExam) return;
    const key = `${selectedStudent}::${selectedExam}`;
    try {
      const snap = await getDocs(query(
        collection(db, COLLECTIONS.STUDENT_RESULTS),
        where('madrasahId', '==', userData.madrasahId),
        where('studentId', '==', selectedStudent),
        where('examId', '==', selectedExam),
        where('status', '==', 'published'),
      ));
      setResult(!snap.empty ? ({ id: snap.docs[0].id, ...snap.docs[0].data() } as Result) : null);
    } finally {
      setResultKey(key);
    }
  }, [userData?.madrasahId, selectedStudent, selectedExam]);

  useEffect(() => {
    if (selectedStudent && selectedExam) fetchResult().catch(e => console.error(e));
  }, [fetchResult, selectedStudent, selectedExam]);

  const filteredStudents = students.filter(s =>
    !search || (s.nameBangla || s.name).toLowerCase().includes(search.toLowerCase()) || s.studentId.toLowerCase().includes(search.toLowerCase())
  );

  const student = students.find(s => s.id === selectedStudent);
  const exam    = exams.find(e => e.id === selectedExam);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.marksheet.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.marksheet.subtitle')}</p>
          </div>
          {!fetching && result && student && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-marksheet"
                filename={`marksheet-${student.studentId}-${selectedExam}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={result.subjects || []}
                columns={marksheetExcelColumns(t)}
              />
            </div>
          )}
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 print:hidden">
          <div>
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('pages.marksheet.selectExamLabel')}</label>
            <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm">
              <option value="">{t('pages.marksheet.selectExamOption')}</option>
              {exams.map(e => <option key={e.id} value={e.id}>{e.nameBangla || e.name}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-gray-600 mb-1">{t('pages.marksheet.selectStudentLabel')}</label>
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder={t('pages.marksheet.searchStudentPlaceholder')}
                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </div>
            {search && (
              <div className="mt-1 bg-white border border-gray-200 rounded-lg shadow-lg max-h-40 overflow-y-auto z-10 relative">
                {filteredStudents.slice(0, 10).map(s => (
                  <button key={s.id} onClick={() => { setSelectedStudent(s.id); setSearch(''); }}
                    className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 border-b border-gray-50 last:border-0">
                    <span className="font-medium">{s.nameBangla || s.name}</span>
                    <span className="text-gray-400 ml-2 text-xs">{s.studentId}</span>
                  </button>
                ))}
              </div>
            )}
            {selectedStudent && !search && student && (
              <p className="text-xs text-gray-600 mt-1">
                {t('pages.marksheet.selectedLabel')}: <strong>{student.nameBangla || student.name}</strong> ({student.studentId})
              </p>
            )}
          </div>
        </div>

        {loading && <Skeleton height="h-48" rounded="rounded-xl" />}

        {fetching && <div className="text-center py-8 text-gray-500">{t('pages.marksheet.loadingResult')}</div>}

        {!fetching && selectedStudent && selectedExam && !result && !loading && (
          <div className="text-center py-12 text-gray-500">
            {t('pages.marksheet.noPublished')}
          </div>
        )}

        {/* Marksheet */}
        {!fetching && result && student && exam && (
          <div id="printable-marksheet" className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            {/* Header */}
            <div className="bg-[#1B4F72] text-white p-6 text-center print:bg-white print:text-gray-900 print:border-b-2 print:border-gray-800">
              <h2 className="text-xl font-bold">{settings.nameBangla || settings.name || t('pages.marksheet.brandFallback')}</h2>
              {settings.address && <p className="text-sm opacity-80 mt-1">{settings.address}</p>}
              <p className="text-base font-semibold mt-3">{exam.nameBangla || exam.name} — {t('pages.marksheet.marksheetSuffix')}</p>
            </div>

            {/* Student info */}
            <div className="grid grid-cols-2 gap-4 p-5 border-b border-gray-100">
              <div className="space-y-1.5 text-sm">
                <div className="flex gap-2"><span className="text-gray-500 w-28">{t('pages.marksheet.labelStudentName')}</span><strong>{student.nameBangla || student.name}</strong></div>
                <div className="flex gap-2"><span className="text-gray-500 w-28">Student ID:</span><span className="font-mono text-xs">{student.studentId}</span></div>
                <div className="flex gap-2"><span className="text-gray-500 w-28">{t('pages.marksheet.labelFatherName')}</span><span>{student.fatherName || '—'}</span></div>
              </div>
              <div className="space-y-1.5 text-sm">
                <div className="flex gap-2"><span className="text-gray-500 w-28">{t('pages.marksheet.labelExam')}</span><strong>{exam.nameBangla || exam.name}</strong></div>
                {result.position && <div className="flex gap-2"><span className="text-gray-500 w-28">{t('pages.marksheet.labelPosition')}</span><strong>{result.position}</strong></div>}
              </div>
            </div>

            {/* Subject marks */}
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                    <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                    <th className="px-4 py-3 text-left">{t('pages.marksheet.colSubject')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.marksheet.colFullMarks')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.marksheet.colObtained')}</th>
                    <th className="px-4 py-3 text-center">{t('pages.marksheet.colGrade')}</th>
                    <th className="px-4 py-3 text-center">{t('pages.marksheet.colEvaluation')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {(result.subjects || []).map((sub, i) => (
                    <tr key={i} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{sub.subjectName}</td>
                      <td className="px-4 py-3 text-right text-gray-700">{sub.totalMarks}</td>
                      <td className="px-4 py-3 text-right font-bold text-gray-900">{sub.marks}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${GRADE_COLOR[sub.grade] || 'bg-gray-100 text-gray-600'}`}>
                          {sub.grade}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center text-xs text-gray-600">{sub.gradeBn}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50" colSpan={2}>{t('pages.marksheet.totalLabel')}</td>
                    <td className="px-4 py-3 text-right">{result.totalMarks}</td>
                    <td className="px-4 py-3 text-right">{result.obtainedMarks}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-sm font-bold px-3 py-1 rounded-full ${GRADE_COLOR[result.grade] || 'bg-gray-100 text-gray-600'}`}>
                        {result.grade}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-sm font-bold text-gray-700">{result.percentage}%</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Footer */}
            <div className="p-5 bg-gray-50 border-t flex items-center justify-between text-sm">
              <span className={`font-bold px-3 py-1 rounded-full text-base ${GRADE_COLOR[result.grade] || 'bg-gray-100 text-gray-600'}`}>
                {result.gradeBn} ({result.grade})
              </span>
              <div className="text-gray-500 text-xs text-right">
                <p>{t('pages.marksheet.principalSignature')}</p>
                <div className="mt-6 border-t border-gray-400 pt-1">________________________</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
