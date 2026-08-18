'use client';

import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, query, where, orderBy, limit
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { getAggregateSum } from '@/lib/stats';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useTranslations } from 'next-intl';
import { useLocale } from '@/contexts/LocaleContext';
import {
  GraduationCap, DollarSign, ClipboardList, Bell,
  CheckCircle, AlertTriangle, Clock, BookOpen,
  TrendingUp, User
} from 'lucide-react';

interface StudentInfo {
  id: string;
  nameBangla?: string;
  name?: string;
  studentId?: string;
  class?: string;
  section?: string;
  rollNo?: string;
  photo?: string;
  fatherName?: string;
  madrasahId?: string;
}

interface FeeRecord {
  id: string;
  feeMonth: string;
  feeYear: string;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  paymentDate?: string;
}

interface AttendanceSummary {
  totalDays: number;
  presentDays: number;
  percentage: number;
}

interface ResultRecord {
  id: string;
  examName?: string;
  totalMarks?: number;
  obtainedMarks?: number;
  grade?: string;
  status: string;
  publishedAt?: unknown;
}

interface Notice {
  id: string;
  title: string;
  body?: string;
  createdAt: unknown;
  pinned?: boolean;
  audience?: string;
}

function formatDate(val: unknown, locale: 'bn' | 'en' = 'bn'): string {
  if (!val) return '—';
  const intlLocale = locale === 'bn' ? 'bn-BD' : 'en-US';
  if (typeof val === 'object' && val !== null && 'seconds' in (val as Record<string, unknown>)) {
    return new Date((val as { seconds: number }).seconds * 1000).toLocaleDateString(intlLocale);
  }
  return new Date(val as string).toLocaleDateString(intlLocale);
}

function getGradeColor(grade: string): string {
  if (!grade) return 'text-gray-600';
  const g = grade.toLowerCase();
  if (g.includes('mumtaz') || g.includes('a+') || g.includes('মমতাজ')) return 'text-green-600';
  if (g.includes('jayyid') || g.includes('a') || g.includes('জায়্যিদ')) return 'text-blue-600';
  if (g.includes('maqbul') || g.includes('b') || g.includes('c') || g.includes('মাকবুল')) return 'text-yellow-600';
  if (g.includes('rasib') || g.includes('f') || g.includes('রাসিব')) return 'text-red-600';
  return 'text-gray-600';
}

export default function ParentPortalPage() {
  const { userData, loading } = useAuth();
  const router = useRouter();
  const { locale } = useLocale();
  const t = useTranslations('parent');
  const tNav = useTranslations('nav');
  const tStudent = useTranslations('student');
  const [student, setStudent] = useState<StudentInfo | null>(null);
  const [fees, setFees] = useState<FeeRecord[]>([]);
  const [totalDue, setTotalDue] = useState(0);
  const [attendance, setAttendance] = useState<AttendanceSummary>({ totalDays: 0, presentDays: 0, percentage: 0 });
  const [results, setResults] = useState<ResultRecord[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [fetching, setFetching] = useState(true);

  useEffect(() => {
    if (!loading && !['parent', 'student', 'donor'].includes(userData?.role || '')) {
      router.push('/dashboard');
    }
  }, [loading, userData, router]);

  const fetchData = useCallback(async () => {
    try {
      if (!userData?.madrasahId) return;
      const madrasahId = userData.madrasahId;
      // Find linked student — parent links by phone or userId
      const studentsQ = query(
        collection(db, 'students'),
        where('madrasahId', '==', madrasahId),
        where('status', '==', 'active'),
        // Parent linked by guardianUserId or own userId for student role
        ...(userData.role === 'student'
          ? [where('userId', '==', userData.id)]
          : [where('guardianUserId', '==', userData.id)])
      );
      const studSnap = await getDocs(studentsQ);

      if (!studSnap.empty) {
        const stdData = { id: studSnap.docs[0].id, ...studSnap.docs[0].data() } as StudentInfo;
        setStudent(stdData);

        // Fees — last 6 months
        const feesQ = query(
          collection(db, 'student_fees'),
          where('madrasahId', '==', madrasahId),
          where('studentId', '==', stdData.id),
          where('status', '==', 'active'),
          orderBy('createdAt', 'desc'),
          limit(6)
        );
        const feesSnap = await getDocs(feesQ);
        setFees(feesSnap.docs.map(d => ({ id: d.id, ...d.data() } as FeeRecord)));

        // C3 ফিক্স — "মোট বকেয়া" শুধু সাম্প্রতিক ৬টি রেকর্ড থেকে নয়, ছাত্রের
        // সব fee record-এর উপর server-side aggregate sum দিয়ে সঠিকভাবে বের করা হচ্ছে
        const dueAgg = await getAggregateSum(
          db, 'student_fees', madrasahId, 'dueAmount',
          [where('studentId', '==', stdData.id), where('paymentStatus', '!=', 'paid')]
        );
        setTotalDue(dueAgg.total);

        // Attendance summary (count from student_attendance)
        const attQ = query(
          collection(db, 'student_attendance'),
          where('madrasahId', '==', madrasahId),
          where('status', '==', 'active'),
          orderBy('date', 'desc'),
          limit(30)
        );
        const attSnap = await getDocs(attQ);
        let present = 0;
        let total = 0;
        attSnap.docs.forEach(d => {
          const attMap = d.data().attendance as Record<string, string>;
          if (attMap && stdData.id in attMap) {
            total++;
            if (attMap[stdData.id] === 'present') present++;
          }
        });
        setAttendance({
          totalDays: total,
          presentDays: present,
          percentage: total > 0 ? Math.round((present / total) * 100) : 0,
        });

        // Results — published only
        const resQ = query(
          collection(db, 'student_results'),
          where('madrasahId', '==', madrasahId),
          where('studentId', '==', stdData.id),
          where('status', '==', 'published'),
          orderBy('createdAt', 'desc'),
          limit(5)
        );
        const resSnap = await getDocs(resQ);
        setResults(resSnap.docs.map(d => ({ id: d.id, ...d.data() } as ResultRecord)));
      }

      // Notices — relevant to role
      const noticesQ = query(
        collection(db, 'notices'),
        where('madrasahId', '==', madrasahId),
        where('status', '==', 'active'),
        orderBy('createdAt', 'desc'),
        limit(5)
      );
      const notSnap = await getDocs(noticesQ);
      setNotices(notSnap.docs.map(d => ({ id: d.id, ...d.data() } as Notice)));
    } finally {
      setFetching(false);
    }
  }, [userData]);

  useEffect(() => {
    fetchData().catch(e => console.error(e));
  }, [fetchData]);

  const attColor = attendance.percentage >= 75 ? 'text-green-600' : attendance.percentage >= 50 ? 'text-yellow-600' : 'text-red-600';

  if (loading || fetching) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64">
          <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            {userData?.role === 'student' ? tNav('myPortal') :
             userData?.role === 'donor' ? tNav('donorPortal') : t('title')}
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">{t('welcome', { name: userData?.name || '' })}</p>
        </div>

        {/* No student linked */}
        {!student && userData?.role !== 'donor' && (
          <div className="bg-yellow-50 border border-yellow-200 rounded-xl p-6 text-center">
            <User size={40} className="mx-auto text-yellow-400 mb-3" />
            <p className="font-medium text-yellow-700">{t('noChild')}</p>
            <p className="text-sm text-yellow-600 mt-1">{t('contactAdmin')}</p>
          </div>
        )}

        {/* Student Info Card */}
        {student && (
          <div className="bg-white rounded-xl border border-gray-200 p-5">
            <div className="flex items-center gap-4">
              {student.photo ? (
                <Image src={student.photo} alt={student.nameBangla || student.name || ''} width={64} height={64} className="w-16 h-16 rounded-full object-cover border-2 border-gray-200" />
              ) : (
                <div className="w-16 h-16 rounded-full bg-[#1B4F72] flex items-center justify-center text-white text-xl font-bold">
                  {(student.nameBangla || student.name || '?')[0]}
                </div>
              )}
              <div className="flex-1">
                <h2 className="text-lg font-bold text-gray-900">{student.nameBangla || student.name}</h2>
                <div className="flex flex-wrap gap-3 mt-1 text-sm text-gray-500">
                  <span className="flex items-center gap-1"><GraduationCap size={13} /> {tStudent('class')}: {student.class}</span>
                  {student.section && <span>{tStudent('section')}: {student.section}</span>}
                  {student.rollNo && <span>{tStudent('roll')}: {student.rollNo}</span>}
                  <span className="font-mono text-xs">{student.studentId}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {student && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Fee Status */}
            <div className={`rounded-xl border-2 p-4 ${totalDue > 0 ? 'border-red-300 bg-red-50' : 'border-green-200 bg-green-50'}`}>
              <div className="flex items-center gap-2 mb-2">
                <DollarSign size={18} className={totalDue > 0 ? 'text-red-500' : 'text-green-500'} />
                <h3 className="font-semibold text-gray-900">{t('feeStatus')}</h3>
              </div>
              {totalDue > 0 ? (
                <>
                  <p className="text-2xl font-bold text-red-600">৳{totalDue.toLocaleString()}</p>
                  <p className="text-xs text-red-600 mt-0.5">{t('hasDue')}</p>
                </>
              ) : (
                <>
                  <p className="text-lg font-bold text-green-600 flex items-center gap-1">
                    <CheckCircle size={16} /> {t('allPaid')}
                  </p>
                </>
              )}
            </div>

            {/* Attendance */}
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <div className="flex items-center gap-2 mb-2">
                <ClipboardList size={18} className="text-[#1B4F72]" />
                <h3 className="font-semibold text-gray-900">{t('attendanceStatus')}</h3>
              </div>
              <p className={`text-2xl font-bold ${attColor}`}>{attendance.percentage}%</p>
              <p className="text-xs text-gray-500 mt-0.5">
                {attendance.presentDays}/{attendance.totalDays} {t('daysLabel')}
                {attendance.percentage < 75 && <span className="text-red-500 ml-1">{t('lowAttendanceWarning')}</span>}
              </p>
              <p className="text-[11px] text-gray-400 mt-1">{t('recentAttendanceNote')}</p>
            </div>

            {/* Latest Result */}
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <div className="flex items-center gap-2 mb-2">
                <BookOpen size={18} className="text-[#1B4F72]" />
                <h3 className="font-semibold text-gray-900">{t('latestResult')}</h3>
              </div>
              {results.length > 0 ? (
                <>
                  <p className="text-xs text-gray-500">{results[0].examName}</p>
                  <p className={`text-xl font-bold mt-1 ${getGradeColor(results[0].grade || '')}`}>
                    {results[0].grade || `${results[0].obtainedMarks}/${results[0].totalMarks}`}
                  </p>
                </>
              ) : (
                <p className="text-sm text-gray-400">{t('noResult')}</p>
              )}
            </div>
          </div>
        )}

        {/* Fee History */}
        {fees.length > 0 && (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100">
              <h2 className="font-semibold text-gray-900">{t('feeHistory')}</h2>
              <p className="text-[11px] text-gray-400 mt-0.5">{t('recentFeeHistoryNote')}</p>
            </div>
            <div className="divide-y divide-gray-50">
              {fees.map(fee => (
                <div key={fee.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{fee.feeMonth} {fee.feeYear}</p>
                    <p className="text-xs text-gray-500">{t('totalColon')} ৳{fee.totalAmount?.toLocaleString()}</p>
                  </div>
                  <div className="text-right">
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                      fee.paymentStatus === 'paid' ? 'bg-green-100 text-green-700' :
                      fee.paymentStatus === 'partial' ? 'bg-yellow-100 text-yellow-700' :
                      'bg-red-100 text-red-700'
                    }`}>
                      {fee.paymentStatus === 'paid' ? <><CheckCircle size={11} /> {t('paid')}</> :
                       fee.paymentStatus === 'partial' ? <><Clock size={11} /> {t('partial')}</> :
                       <><AlertTriangle size={11} /> {t('due')}</>}
                    </span>
                    {fee.dueAmount > 0 && (
                      <p className="text-xs text-red-600 mt-0.5">{t('dueColon')} ৳{fee.dueAmount?.toLocaleString()}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Results History */}
        {results.length > 1 && (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100">
              <h2 className="font-semibold text-gray-900">{t('examResults')}</h2>
            </div>
            <div className="divide-y divide-gray-50">
              {results.map(r => (
                <div key={r.id} className="px-5 py-3 flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-900">{r.examName}</p>
                    <p className="text-xs text-gray-500">{formatDate(r.publishedAt, locale)}</p>
                  </div>
                  <div className="text-right">
                    <p className={`font-bold ${getGradeColor(r.grade || '')}`}>{r.grade}</p>
                    {r.obtainedMarks !== undefined && (
                      <p className="text-xs text-gray-500">{r.obtainedMarks}/{r.totalMarks}</p>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Notices */}
        {notices.length > 0 && (
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-gray-100">
              <h2 className="font-semibold text-gray-900 flex items-center gap-2">
                <Bell size={16} /> {tNav('notices')}
              </h2>
            </div>
            <div className="divide-y divide-gray-50">
              {notices.map(n => (
                <div key={n.id} className="px-5 py-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex-1">
                      <p className="text-sm font-medium text-gray-900 flex items-center gap-1">
                        {n.pinned && <span className="text-orange-500">📌</span>}
                        {n.title}
                      </p>
                      {n.body && <p className="text-xs text-gray-500 mt-0.5 line-clamp-2">{n.body}</p>}
                    </div>
                    <p className="text-xs text-gray-400 whitespace-nowrap">{formatDate(n.createdAt, locale)}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Donor view — show donation history */}
        {userData?.role === 'donor' && (
          <div className="bg-white rounded-xl border border-gray-200 p-5 text-center">
            <TrendingUp size={40} className="mx-auto text-[#1B4F72] mb-3 opacity-40" />
            <p className="text-gray-500">{t('donationHistoryComingSoon')}</p>
            <p className="text-xs text-gray-400 mt-1">{t('donationHistoryHint')}</p>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
