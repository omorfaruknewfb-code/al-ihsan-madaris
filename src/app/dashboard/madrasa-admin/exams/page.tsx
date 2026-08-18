'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, query, where, serverTimestamp, doc, updateDoc, writeBatch,
  orderBy, limit, startAfter, getCountFromServer,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { useToast } from '@/components/ui/Toast';
import { Plus, BookOpen, CheckCircle, Clock, Send, Archive, AlertTriangle, ChevronLeft, ChevronRight } from 'lucide-react';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface Exam {
  id?: string;
  name: string;
  nameBangla: string;
  type: 'midterm' | 'final' | 'monthly';
  classId: string;
  className: string;
  startDate: string;
  endDate: string;
  examStatus: 'upcoming' | 'ongoing' | 'completed';
  madrasahId: string;
  status: string;
  createdAt: unknown;
}

interface ExamMark {
  id?: string;
  examId: string;
  studentId: string;
  studentName: string;
  subjectId: string;
  subjectName: string;
  marksObtained: number;
  totalMarks: number;
  marksStatus: 'draft' | 'approved' | 'archived';
  madrasahId: string;
  status: string;
}

const gradeSystem = [
  { min: 80, max: 100, grade: 'A+', gradeBangla: 'মমতাজ' },
  { min: 65, max: 79, grade: 'A', gradeBangla: 'জায়্যিদ জিদ্দান' },
  { min: 50, max: 64, grade: 'B', gradeBangla: 'জায়্যিদ' },
  { min: 35, max: 49, grade: 'C', gradeBangla: 'মাকবুল' },
  { min: 0, max: 34, grade: 'F', gradeBangla: 'রাসিব' },
];
// ⚠️ gradeBangla ফিল্ড এখানে অপরিবর্তিত (বাংলা) থাকবে — getGrade()-এর মাধ্যমে student_results
// document-এ সরাসরি সংরক্ষিত হয়, যা result-sheet/marksheet/merit-list report পড়ে। শুধু
// on-page grade-scale legend display-র জন্য getGradeUiLabel() ব্যবহার হয়।
const GRADE_LABEL_KEYS: Record<string, string> = { 'A+': 'gradeAPlus', 'A': 'gradeA', 'B': 'gradeB', 'C': 'gradeC', 'F': 'gradeF' };
function getGradeUiLabel(t: (k: string) => string, grade: string): string {
  const key = GRADE_LABEL_KEYS[grade];
  return key ? t(key) : grade;
}

function getGrade(obtained: number, total: number) {
  const pct = total > 0 ? (obtained / total) * 100 : 0;
  return gradeSystem.find(g => pct >= g.min && pct <= g.max) || gradeSystem[gradeSystem.length - 1];
}

export default function ExamsPage() {
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();
  const t = useTranslations('exam');
  const tc = useTranslations('common');
  const [exams, setExams] = useState<Exam[]>([]);
  const [classes, setClasses] = useState<Array<{ id: string; name: string; nameBangla?: string }>>([]);
  const [syncAlerts, setSyncAlerts] = useState<Array<{ id: string; examId: string; status: string; retryCount: number }>>([]);
  const [fetching, setFetching] = useState(true);
  const [showExamForm, setShowExamForm] = useState(false);
  const [showMarksForm, setShowMarksForm] = useState(false);
  const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
  const [saving, setSaving] = useState(true);

  // Pagination — exams collection — Blueprint R04
  const [examCursors, setExamCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [examPageIndex, setExamPageIndex] = useState(0);
  const [examHasNext, setExamHasNext] = useState(false);
  const [examTotalCount, setExamTotalCount] = useState(0);

  const [examForm, setExamForm] = useState({
    nameBangla: '',
    name: '',
    type: 'monthly' as 'monthly' | 'midterm' | 'final',
    classId: '',
    startDate: new Date().toISOString().split('T')[0],
    endDate: new Date().toISOString().split('T')[0],
  });

  const [marksEntry, setMarksEntry] = useState<Array<{ studentId: string; studentName: string; obtained: string; total: string; subjectName: string }>>([]);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal') && !hasRole('teacher')) {
      router.push('/dashboard');
    }
  }, [userData, loading, hasRole, router]);

  // classes/syncAlerts — attendance/marks entry-র জন্য দরকারি সহায়ক তালিকা, pagination scope-এর বাইরে (ইচ্ছাকৃতভাবে exempt)
  // M3 ফিক্স — ছাত্র তালিকা এখানে prefetch করা হয় না, openMarksEntry-এ classId দিয়ে targeted fetch হয়
  const fetchAux = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const [clSnap, syncSnap] = await Promise.all([
        getDocs(query(collection(db, 'classes'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
        getDocs(query(collection(db, COLLECTIONS.FAILED_SYNC_LOG), where('madrasahId', '==', mid))),
      ]);
      setClasses(clSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string }>);
      setSyncAlerts(
        syncSnap.docs
          .map(d => ({ id: d.id, ...d.data() }) as { id: string; examId: string; status: string; retryCount: number })
          .filter(s => s.status === 'pending' || s.status === 'permanently_failed')
      );
    } catch (e) { console.error(e); }
  }, [userData?.madrasahId]);

  // exams collection — বছরের পর বছর জমে, Blueprint R04 অনুযায়ী cursor-based pagination
  const fetchExamsPage = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = examCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'exams'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('createdAt', 'desc'),
      ] as const;
      const examQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [exSnap, countSnap] = await Promise.all([
        getDocs(examQuery),
        getCountFromServer(query(collection(db, 'exams'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);

      setExams(exSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Exam[]);
      setExamTotalCount(countSnap.data().count);
      setExamHasNext(exSnap.docs.length === PAGE_SIZE);
      const lastDoc = exSnap.docs[exSnap.docs.length - 1] || null;
      setExamCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setExamPageIndex(targetPageIndex);
    } catch (e) { console.error(e); }
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchData = useCallback(async () => {
    try {
      await Promise.all([fetchAux(), fetchExamsPage(0, [null])]);
    } finally { setFetching(false); }
  }, [fetchAux, fetchExamsPage]);

  useEffect(() => {
    if (userData?.madrasahId) fetchData();
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToExamNext = () => examHasNext && fetchExamsPage(examPageIndex + 1, examCursors);
  const goToExamPrev = () => examPageIndex > 0 && fetchExamsPage(examPageIndex - 1, examCursors);

  const handleCreateExam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    try {
      const cls = classes.find(c => c.id === examForm.classId);
      await addDoc(collection(db, 'exams'), {
        ...examForm,
        className: cls?.nameBangla || cls?.name || '',
        examStatus: 'upcoming',
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });
      showToast('success', t('successExamCreated'));
      setShowExamForm(false);
      fetchExamsPage(0, [null]);
    } catch {
      showToast('error', t('errorExamCreateFailed'));
    } finally {
      setSaving(false);
    }
  };

  const openMarksEntry = async (exam: Exam) => {
    setSelectedExam(exam);
    // M3 ফিক্স — পুরো মাদ্রাসার সব ছাত্র আগে থেকে fetch না করে, শুধু এই পরীক্ষার
    // classId-এর ছাত্রদের সার্ভারে filter করে আনা হচ্ছে (Blueprint M21 — targeted query)
    let classStudents: Array<{ id: string; name: string; nameBangla?: string; classId?: string }> = [];
    try {
      const stSnap = await getDocs(query(
        collection(db, 'students'),
        where('madrasahId', '==', userData?.madrasahId),
        where('status', '==', 'active'),
        where('classId', '==', exam.classId),
      ));
      classStudents = stSnap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; name: string; nameBangla?: string; classId?: string }>;
    } catch {
      classStudents = [];
    }
    setMarksEntry(classStudents.map(s => ({
      studentId: s.id,
      studentName: s.nameBangla || s.name,
      obtained: '',
      total: '100',
      subjectName: t('generalSubjectLabel'),
    })));
    // বিদ্যমান নম্বর থাকলে marksEntry-তে fill করা (draft edit flow)
    try {
      const snap = await getDocs(query(collection(db, 'exam_marks'), where('examId', '==', exam.id), where('madrasahId', '==', userData?.madrasahId)));
      const existingMarks = snap.docs.map(d => ({ id: d.id, ...d.data() })) as ExamMark[];
      if (existingMarks.length > 0) {
        setMarksEntry(prev => prev.map(m => {
          const found = existingMarks.find(em => em.studentId === m.studentId);
          return found ? { ...m, obtained: String(found.marksObtained ?? ''), total: String(found.totalMarks ?? m.total) } : m;
        }));
      }
    } catch { /* কোনো বিদ্যমান নম্বর নেই — খালি form থাকবে */ }
    setShowMarksForm(true);
  };

  // ID-অনুপযুক্ত characters sanitize করা — deterministic doc ID তৈরির জন্য
  const sanitizeIdPart = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '_');

  const handleSaveMarks = async () => {
    if (!selectedExam || !userData?.madrasahId) return;

    // T26 Archive Policy guard — Publish-এর পর marksStatus archived, নতুন draft entry নিষিদ্ধ
    // (মূল enforcement firestore.rules-এ — এটা শুধু স্পষ্ট error message দেখানোর জন্য)
    if (selectedExam.examStatus === 'completed') {
      showToast('error', t('examAlreadyPublishedError'));
      setShowMarksForm(false);
      return;
    }

    const entries = marksEntry.filter(m => m.obtained !== '');

    // বাগ ফিক্স #৫ — marksObtained কখনো totalMarks-এর বেশি হতে পারবে না
    const invalid = entries.find(m => {
      const obtained = parseFloat(m.obtained) || 0;
      const total = parseFloat(m.total) || 0;
      return obtained < 0 || total <= 0 || obtained > total;
    });
    if (invalid) {
      showToast('error', t('invalidMarksError', { name: invalid.studentName }));
      return;
    }

    try {
      // বাগ ফিক্স #২ ও #১৫ — একই ছাত্র/exam/subject-এর জন্য Deterministic Document ID
      // (examId_studentId_subjectName) ব্যবহার করে upsert (duplicate draft entry রোধ),
      // এবং একটার পর একটা addDoc-এর বদলে writeBatch দিয়ে সব একসাথে লেখা (performance)
      const BATCH_SIZE = 400; // নিরাপদ মার্জিন — max 500 ops/batch
      for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        const chunk = entries.slice(i, i + BATCH_SIZE);
        const batch = writeBatch(db);
        for (const entry of chunk) {
          const markDocId = `MARK_${selectedExam.id}_${sanitizeIdPart(entry.studentId)}_${sanitizeIdPart(entry.subjectName)}`;
          const markRef = doc(db, 'exam_marks', markDocId);
          batch.set(markRef, {
            examId: selectedExam.id,
            studentId: entry.studentId,
            studentName: entry.studentName,
            subjectName: entry.subjectName,
            marksObtained: parseFloat(entry.obtained) || 0,
            totalMarks: parseFloat(entry.total) || 100,
            marksStatus: 'draft',
            madrasahId: userData.madrasahId,
            status: 'active',
            updatedAt: serverTimestamp(),
            updatedBy: userData.id,
            createdAt: serverTimestamp(),
            createdBy: userData.id,
          }, { merge: true });
        }
        await batch.commit();
      }
      showToast('success', t('successMarksSaved', { count: entries.length }));
      setShowMarksForm(false);
    } catch {
      showToast('error', t('errorMarksSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handlePublishResult = async (exam: Exam) => {
    if (!userData?.madrasahId) return;
    const mid = userData.madrasahId;
    try {
      // Get draft marks
      const marksSnap = await getDocs(query(
        collection(db, 'exam_marks'),
        where('examId', '==', exam.id),
        where('madrasahId', '==', mid),
        where('marksStatus', '==', 'draft'),
      ));

      if (marksSnap.empty) {
        showToast('error', t('errorNoDraftMarks'));
        return;
      }

      // Blueprint v1.0 R05 — T17-এ insert-এর আগে (studentId + examId) duplicate check বাধ্যতামূলক
      const existingResultsSnap = await getDocs(query(
        collection(db, 'student_results'),
        where('madrasahId', '==', mid),
        where('examId', '==', exam.id),
      ));
      const alreadyPublished = new Set(
        existingResultsSnap.docs.map(d => `${d.data().studentId}__${d.data().subjectName}`)
      );

      const marksToSync = marksSnap.docs.filter(mDoc => {
        const m = mDoc.data();
        return !alreadyPublished.has(`${m.studentId}__${m.subjectName}`);
      });

      if (marksToSync.length === 0) {
        showToast('error', t('errorAlreadyPublished'));
        return;
      }

      // Blueprint v1.0 R05 — Transaction/Batched Write বাধ্যতামূলক (max 500 ops/batch)
      const BATCH_SIZE = 200; // প্রতি batch-এ ২টি করে op (create + archive) → নিরাপদ মার্জিন
      try {
        for (let i = 0; i < marksToSync.length; i += BATCH_SIZE) {
          const chunk = marksToSync.slice(i, i + BATCH_SIZE);
          const batch = writeBatch(db);

          for (const mDoc of chunk) {
            const m = mDoc.data();
            const gradeInfo = getGrade(m.marksObtained, m.totalMarks);
            const resultRef = doc(collection(db, 'student_results'));
            batch.set(resultRef, {
              examId: exam.id,
              examName: exam.nameBangla || exam.name,
              studentId: m.studentId,
              studentName: m.studentName,
              subjectName: m.subjectName,
              obtainedMarks: m.marksObtained,
              totalMarks: m.totalMarks,
              percentage: Math.round((m.marksObtained / m.totalMarks) * 100),
              grade: gradeInfo.grade,
              gradeBangla: gradeInfo.gradeBangla,
              resultStatus: 'published',
              madrasahId: mid,
              status: 'active',
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
              createdBy: userData.id,
              updatedBy: userData.id,
            });
            // T26 Archive Policy — Publish-এর পর status → archived (delete নয়)
            batch.update(doc(db, 'exam_marks', mDoc.id), {
              marksStatus: 'archived',
              status: 'archived',
              updatedAt: serverTimestamp(),
            });
          }

          await batch.commit();
        }

        await updateDoc(doc(db, 'exams', exam.id!), { examStatus: 'completed', updatedAt: serverTimestamp() });
        showToast('success', t('successResultPublished', { count: marksToSync.length }));
        fetchExamsPage(examPageIndex, examCursors);
      } catch (batchError) {
        // Blueprint v1.0 §8.9 / M08 ধাপ ৪ — ব্যর্থ হলে exam_marks-কে 'approved' হিসেবে চিহ্নিত করে
        // failed_sync_log-এ Log করা হচ্ছে, যাতে retryFailedResultSync (Cloud Function, প্রতি ৩০ মিনিটে)
        // স্বয়ংক্রিয়ভাবে max 3 বার Retry করতে পারে।
        console.error('Result publish batch failed:', batchError);
        const remainingMarksSnap = await getDocs(query(
          collection(db, 'exam_marks'),
          where('examId', '==', exam.id),
          where('madrasahId', '==', mid),
          where('marksStatus', '==', 'draft'),
        ));
        await Promise.all(
          remainingMarksSnap.docs.map(d => updateDoc(doc(db, 'exam_marks', d.id), { status: 'approved' }))
        );
        await addDoc(collection(db, COLLECTIONS.FAILED_SYNC_LOG), {
          examId: exam.id,
          madrasahId: mid,
          status: 'pending',
          retryCount: 0,
          lastError: String(batchError),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        showToast('error', t('errorSyncIssue'));
      }
    } catch (e) {
      console.error(e);
      showToast('error', t('errorPublishFailed'));
    }
  };

  const typeLabels: Record<string, string> = { monthly: t('examType.monthly'), midterm: t('examType.midterm'), final: t('examType.final') };
  const statusBadge = (status: string) => {
    const map: Record<string, string> = { upcoming: 'bg-blue-100 text-blue-700', ongoing: 'bg-yellow-100 text-yellow-700', completed: 'bg-green-100 text-green-700' };
    const labels: Record<string, string> = { upcoming: t('examStatus.upcoming'), ongoing: t('examStatus.ongoing'), completed: t('examStatus.completed') };
    return <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${map[status] || 'bg-gray-100 text-gray-600'}`}>{labels[status] || status}</span>;
  };

  if (loading || fetching) {
    return <DashboardLayout><div className="space-y-4">{[...Array(4)].map((_, i) => <div key={i} className="h-16 skeleton rounded-xl" />)}</div></DashboardLayout>;
  }

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {(hasRole('madrasa_admin') || hasRole('principal')) && (
            <button onClick={() => setShowExamForm(true)} className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg hover:bg-[#154066] text-sm font-medium">
              <Plus size={16} /> {t('createExamButton')}
            </button>
          )}
        </div>

        {/* Result Sync Alert — Blueprint v1.0 §8.9 / M08 ধাপ ৪ */}
        {syncAlerts.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
            <AlertTriangle size={20} className="text-red-500 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-red-800">
                {t('syncAlertHeading', { count: syncAlerts.length })}
              </p>
              <p className="text-xs text-red-600 mt-0.5">
                {syncAlerts.some(s => s.status === 'permanently_failed')
                  ? t('syncAlertPermanentFailed')
                  : t('syncAlertRetrying')}
              </p>
            </div>
          </div>
        )}

        {/* Grade Scale Card */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
          <p className="text-xs font-semibold text-gray-500 uppercase mb-3">{t('gradeScaleHeading')}</p>
          <div className="flex flex-wrap gap-2">
            {gradeSystem.map(g => (
              <div key={g.grade} className="text-xs bg-gray-50 border border-gray-200 rounded-lg px-3 py-1.5">
                <span className="font-bold text-[#1B4F72]">{g.grade}</span>
                <span className="text-gray-500 mx-1">—</span>
                <span className="text-gray-700">{getGradeUiLabel(t, g.grade)}</span>
                <span className="text-gray-400 ml-1">({g.min}–{g.max})</span>
              </div>
            ))}
          </div>
        </div>

        {/* Exams Table */}
        <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
            <BookOpen size={18} className="text-[#1B4F72]" />
            <h2 className="font-semibold text-gray-900">{t('examListHeading')}</h2>
            <span className="ml-auto text-xs bg-gray-100 text-gray-600 px-2 py-1 rounded-full">{examTotalCount}{t('countSuffix')}</span>
          </div>
          <div className="table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 border-b border-gray-100">
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colExamName')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colType')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colClass')}</th>
                  <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('colDate')}</th>
                  <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('colStatus')}</th>
                  <th className="px-4 py-3 font-semibold text-gray-700 text-right">{t('colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {exams.length === 0 ? (
                  <tr><td colSpan={6} className="p-0"><EmptyState icon={BookOpen} title={t('noExams')} compact /></td></tr>
                ) : exams.map(exam => (
                  <tr key={exam.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{exam.nameBangla || exam.name}</td>
                    <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{typeLabels[exam.type]}</td>
                    <td className="px-4 py-3 text-gray-600 hidden md:table-cell">{exam.className}</td>
                    <td className="px-4 py-3 text-gray-500 text-xs hidden lg:table-cell">{exam.startDate} – {exam.endDate}</td>
                    <td className="px-4 py-3 text-center">{statusBadge(exam.examStatus)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center gap-2 justify-end">
                        {exam.examStatus !== 'completed' && (
                          <button onClick={() => openMarksEntry(exam)} className="text-xs bg-blue-50 text-blue-700 px-3 py-1 rounded-lg hover:bg-blue-100 flex items-center gap-1">
                            <Clock size={12} /> {t('enterMarks')}
                          </button>
                        )}
                        {exam.examStatus !== 'completed' && (
                          <button onClick={() => handlePublishResult(exam)} className="text-xs bg-green-50 text-green-700 px-3 py-1 rounded-lg hover:bg-green-100 flex items-center gap-1">
                            <Send size={12} /> {t('publishResult')}
                          </button>
                        )}
                        {exam.examStatus === 'completed' && (
                          <span className="text-xs text-green-600 flex items-center gap-1"><CheckCircle size={12} /> {t('publishedBadge')}</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Pagination — Blueprint R04 */}
          <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
            <span className="text-gray-500">{t('pageShowingCount', { page: examPageIndex + 1, shown: exams.length, total: examTotalCount })}</span>
            <div className="flex items-center gap-2">
              <button onClick={goToExamPrev} disabled={examPageIndex === 0} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                <ChevronLeft size={14} /> {tc('previous')}
              </button>
              <button onClick={goToExamNext} disabled={!examHasNext} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                {tc('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Create Exam Modal */}
      {showExamForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowExamForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100">
              <h2 className="text-lg font-semibold text-gray-900">{t('createExamButton')}</h2>
            </div>
            <form onSubmit={handleCreateExam} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameBanglaLabel')}</label>
                <input required value={examForm.nameBangla} onChange={e => setExamForm(p => ({ ...p, nameBangla: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" placeholder={t('namePlaceholder')} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('typeLabel')}</label>
                  <select value={examForm.type} onChange={e => setExamForm(p => ({ ...p, type: e.target.value as 'monthly' }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="monthly">{t('examType.monthly')}</option>
                    <option value="midterm">{t('examType.midterm')}</option>
                    <option value="final">{t('examType.final')}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('classLabel')}</label>
                  <select required value={examForm.classId} onChange={e => setExamForm(p => ({ ...p, classId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                    <option value="">{t('selectPlaceholder')}</option>
                    {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('startDate')}</label>
                  <input type="date" value={examForm.startDate} onChange={e => setExamForm(p => ({ ...p, startDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('endDate')}</label>
                  <input type="date" value={examForm.endDate} onChange={e => setExamForm(p => ({ ...p, endDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowExamForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? t('creatingInProgress') : t('createButton')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Marks Entry Modal */}
      {showMarksForm && selectedExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowMarksForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
            <div className="p-5 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">{t('marksEntryHeading')}</h2>
                <p className="text-sm text-gray-500">{selectedExam.nameBangla} — {selectedExam.className}</p>
              </div>
              <span className="text-xs bg-yellow-100 text-yellow-700 px-2 py-1 rounded-full flex items-center gap-1"><Archive size={12} /> Draft</span>
            </div>
            <div className="flex-1 overflow-y-auto p-5">
              <div className="space-y-2">
                {marksEntry.map((entry, idx) => (
                  <div key={entry.studentId} className="flex items-center gap-3 bg-gray-50 rounded-lg px-3 py-2">
                    <span className="text-xs text-gray-400 w-5">{idx + 1}</span>
                    <span className="flex-1 text-sm text-gray-900">{entry.studentName}</span>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min="0"
                        max={entry.total}
                        value={entry.obtained}
                        onChange={e => setMarksEntry(prev => prev.map((m, i) => i === idx ? { ...m, obtained: e.target.value } : m))}
                        placeholder={t('obtainedPlaceholder')}
                        className="w-20 border border-gray-300 rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                      />
                      <span className="text-gray-400 text-sm">/</span>
                      <input
                        type="number"
                        value={entry.total}
                        onChange={e => setMarksEntry(prev => prev.map((m, i) => i === idx ? { ...m, total: e.target.value } : m))}
                        className="w-16 border border-gray-300 rounded px-2 py-1 text-sm text-center focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                      />
                    </div>
                    {entry.obtained && (
                      <span className={`text-xs font-bold w-8 text-center ${getGrade(parseFloat(entry.obtained), parseFloat(entry.total)).grade === 'F' ? 'text-red-600' : 'text-green-600'}`}>
                        {getGrade(parseFloat(entry.obtained), parseFloat(entry.total)).grade}
                      </span>
                    )}
                  </div>
                ))}
                {marksEntry.length === 0 && (
                  <p className="text-center text-gray-400 py-8">{t('noStudentsInClass')}</p>
                )}
              </div>
            </div>
            <div className="p-5 border-t border-gray-100 flex gap-3">
              <button onClick={() => setShowMarksForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
              <button onClick={handleSaveMarks} disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                {saving ? tc('saving') : t('saveDraftButton')}
              </button>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
