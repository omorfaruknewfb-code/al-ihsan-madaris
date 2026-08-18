'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, AlertTriangle } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
interface AttDoc {
  classId: string;
  date: string;
  attendance: Record<string, 'present' | 'absent' | 'sick' | 'leave'>;
}

interface StudentStat {
  studentId: string;
  name: string;
  classId: string;
  mobile?: string;
  fatherName?: string;
  total: number;
  present: number;
  percentage: number;
}

const MONTH_KEYS = ['month1','month2','month3','month4','month5','month6','month7','month8','month9','month10','month11','month12'];

function lowAttendanceExcelColumns(classes: Record<string, string>, t: (k: string) => string): ExportColumn<StudentStat>[] {
  return [
    { header: t('pages.low-attendance.colName'), accessor: r => r.name },
    { header: t('pages.low-attendance.colClass'), accessor: r => classes[r.classId] || '—' },
    { header: t('pages.low-attendance.colFather'), accessor: r => r.fatherName || '—' },
    { header: t('pages.low-attendance.colMobile'), accessor: r => r.mobile || '—' },
    { header: t('pages.low-attendance.colTotalDays'), accessor: r => r.total },
    { header: t('pages.low-attendance.colPresent'), accessor: r => r.present },
    { header: t('pages.low-attendance.colPercentage'), accessor: r => r.percentage },
  ];
}

export default function LowAttendanceReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [stats, setStats] = useState<StudentStat[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [threshold, setThreshold] = useState(75);
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;

      const [attSnap, studSnap, classSnap, setSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENT_ATTENDANCE),
          where('madrasahId', '==', userData.madrasahId),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.CLASSES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
      ]);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }

      const classMap: Record<string, string> = {};
      classSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name: string };
        classMap[d.id] = data.nameBangla || data.name;
      });
      setClasses(classMap);

      const studMap: Record<string, { name: string; classId: string; mobile?: string; fatherName?: string }> = {};
      studSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name?: string; classId?: string; mobile?: string; fatherName?: string };
        studMap[d.id] = {
          name: data.nameBangla || data.name || d.id,
          classId: data.classId || '',
          mobile: data.mobile,
          fatherName: data.fatherName,
        };
      });

      const tally: Record<string, { total: number; present: number; classId: string }> = {};
      attSnap.docs.forEach(d => {
        const data = d.data() as AttDoc;
        Object.entries(data.attendance || {}).forEach(([sid, status]) => {
          if (!tally[sid]) tally[sid] = { total: 0, present: 0, classId: data.classId };
          tally[sid].total++;
          if (status === 'present') tally[sid].present++;
        });
      });

      const result: StudentStat[] = Object.entries(tally)
        .map(([sid, t]) => ({
          studentId: sid,
          name: studMap[sid]?.name || sid,
          classId: studMap[sid]?.classId || t.classId,
          mobile: studMap[sid]?.mobile,
          fatherName: studMap[sid]?.fatherName,
          total: t.total,
          present: t.present,
          percentage: t.total > 0 ? Math.round((t.present / t.total) * 100) : 0,
        }))
        .filter(s => s.percentage < threshold)
        .sort((a, b) => a.percentage - b.percentage);

      setStats(result);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear, threshold]);

  useEffect(() => { fetchData(); }, [fetchData]);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.low-attendance.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.low-attendance.subtitle')}</p>
          </div>
          {stats.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-low-attendance"
                filename={`low-attendance-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={stats}
                columns={lowAttendanceExcelColumns(classes, t)}
              />
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <select value={selectedMonth} onChange={e => setSelectedMonth(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {MONTH_KEYS.map((mk, i) => <option key={i} value={i}>{t(`pages.low-attendance.${mk}`)}</option>)}
          </select>
          <select value={selectedYear} onChange={e => setSelectedYear(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {[2024,2025,2026,2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <span>{t('pages.low-attendance.thresholdLabel')}:</span>
            <input type="number" value={threshold} onChange={e => setThreshold(Number(e.target.value))}
              min={0} max={100}
              className="w-16 px-2 py-2 border border-gray-300 rounded-lg text-sm text-center" />
            <span>{t('pages.low-attendance.thresholdSuffix')}</span>
          </div>
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.low-attendance.viewReport')}
          </button>
        </div>

        {stats.length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
            <AlertTriangle size={20} className="text-red-600 flex-shrink-0 mt-0.5" />
            <p className="text-sm text-red-700">
              <strong>{t('pages.low-attendance.alertStrong', { count: stats.length })}</strong> {t('pages.low-attendance.alertRest', { threshold })}
            </p>
          </div>
        )}

        {fetching ? (
          <SkeletonList count={5} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : stats.length === 0 ? (
          <EmptyState title={t('pages.low-attendance.emptyState', { threshold })} />
        ) : (
          <div id="printable-low-attendance" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.low-attendance.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.low-attendance.colClass')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.low-attendance.colFather')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.low-attendance.colMobile')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.low-attendance.colTotalDays')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.low-attendance.colPresent')}</th>
                  <th className="px-4 py-3 text-center">{t('pages.low-attendance.colPercentage')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {stats.map((s, i) => (
                  <tr key={s.studentId} className="hover:bg-red-50 group">
                    <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-red-50">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{s.name}</td>
                    <td className="px-4 py-3 text-gray-600">{classes[s.classId] || '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{s.fatherName || '—'}</td>
                    <td className="px-4 py-3 text-gray-600">{s.mobile || '—'}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{s.total}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{s.present}</td>
                    <td className="px-4 py-3 text-center">
                      <span className="text-xs font-bold px-2 py-1 rounded-full bg-red-100 text-red-700">
                        {s.percentage}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t">
              {t('pages.low-attendance.footerSummary', { count: stats.length, month: t(`pages.low-attendance.${MONTH_KEYS[selectedMonth]}`), year: selectedYear })}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
