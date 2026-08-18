'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Info } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface ResultDoc {
  examId: string;
  studentId: string;
  subjectName?: string;
  obtainedMarks?: number;
  totalMarks?: number;
  grade?: string;
  status?: string;
}

interface TeacherDoc {
  id: string;
  name: string;
  nameBangla?: string;
  subject?: string;
}

interface TeacherStat {
  teacherId: string;
  teacherName: string;
  subjectName: string;
  total: number;
  passed: number;
  failed: number;
  sumPct: number;
  avgPercentage: number;
}

function teacherResultExcelColumns(t: (k: string) => string): ExportColumn<TeacherStat>[] {
  return [
    { header: t('pages.teacher-result.colTeacher'), accessor: r => r.teacherName },
    { header: t('pages.teacher-result.colSubject'), accessor: r => r.subjectName },
    { header: t('pages.teacher-result.colTotalStudents'), accessor: r => r.total },
    { header: t('pages.teacher-result.colPassed'), accessor: r => r.passed },
    { header: t('pages.teacher-result.colFailed'), accessor: r => r.failed },
    { header: t('pages.teacher-result.colPassPct'), accessor: r => r.total > 0 ? Math.round((r.passed / r.total) * 100) : 0 },
    { header: t('pages.teacher-result.colAvgPct'), accessor: r => r.avgPercentage },
  ];
}

export default function TeacherResultReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [stats, setStats] = useState<TeacherStat[]>([]);
  const [unmatchedSubjects, setUnmatchedSubjects] = useState<string[]>([]);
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
      const [resSnap, teacherSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENT_RESULTS),
          where('madrasahId', '==', userData.madrasahId),
          where('examId', '==', selectedExam),
          where('status', '==', 'published'),
        )),
        getDocs(query(collection(db, COLLECTIONS.TEACHERS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
      ]);

      const teachers = teacherSnap.docs.map(d => ({ id: d.id, ...d.data() })) as TeacherDoc[];

      // NOTE (data model limitation): exam_marks/student_results-এ কোনো teacherId
      // field নেই — শুধু subjectName আছে। Teacher document-এও একটি মাত্র
      // free-text `subject` field থাকে (একজন শিক্ষক = একটি বিষয়, multi-subject
      // assignment নেই)। তাই এই রিপোর্ট subjectName === teacher.subject মিলিয়ে
      // attribution করে — Blueprint v1.0-এ teacherId on exam_marks যোগ করা হলে
      // এই join সরাসরি ও নির্ভুল হবে।
      const subjectToTeacher: Record<string, TeacherDoc> = {};
      teachers.forEach(t => {
        if (t.subject) subjectToTeacher[t.subject] = t;
      });

      const tally: Record<string, TeacherStat> = {};
      const unmatched = new Set<string>();

      resSnap.docs.forEach(d => {
        const data = d.data() as ResultDoc;
        const subject = data.subjectName || '';
        const teacher = subjectToTeacher[subject];
        const obtained = data.obtainedMarks || 0;
        const total = data.totalMarks || 0;
        const pct = total > 0 ? (obtained / total) * 100 : 0;

        if (!teacher) {
          if (subject) unmatched.add(subject);
          return;
        }

        const key = teacher.id;
        if (!tally[key]) {
          tally[key] = {
            teacherId: teacher.id,
            teacherName: teacher.nameBangla || teacher.name,
            subjectName: subject,
            total: 0, passed: 0, failed: 0, sumPct: 0, avgPercentage: 0,
          };
        }
        const t = tally[key];
        t.total++;
        t.sumPct += pct;
        if (data.grade === 'F') t.failed++;
        else t.passed++;
      });

      const result = Object.values(tally).map(t => ({
        ...t,
        avgPercentage: t.total > 0 ? Math.round(t.sumPct / t.total) : 0,
      }));

      result.sort((a, b) => b.avgPercentage - a.avgPercentage);
      setStats(result);
      setUnmatchedSubjects(Array.from(unmatched));
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedExam]);

  useEffect(() => { if (selectedExam) fetchData(); }, [fetchData, selectedExam]);

  const exam = exams.find(e => e.id === selectedExam);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800"><ChevronLeft size={22} /></Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.teacher-result.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.teacher-result.subtitle')}</p>
          </div>
          {stats.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-teacher-result"
                filename={`teacher-result-${selectedExam}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={stats}
                columns={teacherResultExcelColumns(t)}
              />
            </div>
          )}
        </div>

        <div className="flex gap-3 print:hidden">
          <select value={selectedExam} onChange={e => setSelectedExam(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm flex-1 max-w-xs">
            <option value="">{t('pages.teacher-result.selectExam')}</option>
            {exams.map(e => <option key={e.id} value={e.id}>{e.nameBangla || e.name}</option>)}
          </select>
        </div>

        {fetching ? (
          <SkeletonList count={3} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : !selectedExam ? (
          <div className="text-center py-12 text-gray-500">{t('pages.teacher-result.promptSelect')}</div>
        ) : stats.length === 0 && unmatchedSubjects.length === 0 ? (
          <EmptyState title={t('pages.teacher-result.noPublished')} />
        ) : (
          <>
            {exam && <h2 className="text-base font-semibold text-gray-700">{exam.nameBangla || exam.name} — {t('pages.teacher-result.analysisSuffix')}</h2>}

            {unmatchedSubjects.length > 0 && (
              <div className="flex items-start gap-2 bg-yellow-50 border border-yellow-200 rounded-lg px-4 py-3 text-sm text-yellow-800 print:hidden">
                <Info size={16} className="mt-0.5 flex-shrink-0" />
                <div>
                  {t('pages.teacher-result.noMatchedTeachers')}{' '}
                  <span className="font-medium">{unmatchedSubjects.join(', ')}</span>
                </div>
              </div>
            )}

            {stats.length > 0 && (
              <div id="printable-teacher-result" className="bg-white rounded-xl border border-gray-200 table-wrapper">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                      <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">{t('pages.teacher-result.colTeacher')}</th>
                      <th className="px-4 py-3 text-left">{t('pages.teacher-result.colSubject')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.teacher-result.colTotalStudents')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.teacher-result.colPassed')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.teacher-result.colFailed')}</th>
                      <th className="px-4 py-3 text-right">{t('pages.teacher-result.colPassPct')}</th>
                      <th className="px-4 py-3 text-center">{t('pages.teacher-result.colAvgPct')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {stats.map(s => (
                      <tr key={s.teacherId} className="hover:bg-gray-50 group">
                        <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{s.teacherName}</td>
                        <td className="px-4 py-3 text-gray-600">{s.subjectName}</td>
                        <td className="px-4 py-3 text-right text-gray-700">{s.total}</td>
                        <td className="px-4 py-3 text-right text-green-700 font-medium">{s.passed}</td>
                        <td className="px-4 py-3 text-right text-red-600">{s.failed}</td>
                        <td className="px-4 py-3 text-right">
                          <span className={`text-xs font-medium px-2 py-0.5 rounded-full
                            ${s.total > 0 && (s.passed / s.total * 100) >= 75 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                            {s.total > 0 ? Math.round(s.passed / s.total * 100) : 0}%
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center font-semibold text-gray-900">{s.avgPercentage}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </DashboardLayout>
  );
}
