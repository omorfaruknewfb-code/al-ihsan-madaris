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

interface AttRecord {
  classId: string;
  date: string;
  attendance: Record<string, 'present' | 'absent' | 'sick' | 'leave'>;
}

const MONTH_KEYS = ['month1','month2','month3','month4','month5','month6','month7','month8','month9','month10','month11','month12'];

interface MonthlyAttendanceRow {
  studentId: string;
  name: string;
  present: number;
  absent: number;
  sick: number;
  leave: number;
  total: number;
  percentage: number;
}

function monthlyAttendanceExcelColumns(t: (k: string) => string): ExportColumn<MonthlyAttendanceRow>[] {
  return [
    { header: t('pages.monthly-attendance.colStudentName'), accessor: r => r.name },
    { header: t('pages.monthly-attendance.colPresent'), accessor: r => r.present },
    { header: t('pages.monthly-attendance.colAbsent'), accessor: r => r.absent },
    { header: t('pages.monthly-attendance.colSick'), accessor: r => r.sick },
    { header: t('pages.monthly-attendance.colLeave'), accessor: r => r.leave },
    { header: t('pages.monthly-attendance.colTotalDays'), accessor: r => r.total },
    { header: t('pages.monthly-attendance.colPercentage'), accessor: r => r.percentage },
  ];
}

export default function MonthlyAttendanceReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [records, setRecords] = useState<AttRecord[]>([]);
  const [students, setStudents] = useState<Record<string, string>>({});
  const [classes, setClasses] = useState<Array<{ id: string; nameBangla?: string; name: string }>>([]);
  const [fetching, setFetching] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedClass, setSelectedClass] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.CLASSES),
      where('madrasahId', '==', userData.madrasahId),
      where('status', '==', 'active')
    )).then(snap => setClasses(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; nameBangla?: string; name: string }>));

    getDocs(query(collection(db, COLLECTIONS.STUDENTS),
      where('madrasahId', '==', userData.madrasahId),
      where('status', '==', 'active')
    )).then(snap => {
      const map: Record<string, string> = {};
      snap.docs.forEach(d => { const data = d.data(); map[d.id] = data.nameBangla || data.name || d.id; });
      setStudents(map);
    });

    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(snap => {
        if (snap.docs.length > 0) {
          setSettings(snap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  const fetchReport = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      // Build date range for the month
      const year = selectedYear;
      const month = selectedMonth + 1;
      const pad = (n: number) => String(n).padStart(2, '0');
      const fromDate = `${year}-${pad(month)}-01`;
      const daysInMonth = new Date(year, month, 0).getDate();
      const toDate = `${year}-${pad(month)}-${pad(daysInMonth)}`;

      const snap = await getDocs(query(
        collection(db, COLLECTIONS.STUDENT_ATTENDANCE),
        where('madrasahId', '==', userData.madrasahId),
        where('status', '==', 'active'),
      ));
      const filtered = snap.docs
        .map(d => d.data() as AttRecord)
        .filter(r => r.date >= fromDate && r.date <= toDate)
        .filter(r => !selectedClass || r.classId === selectedClass);
      setRecords(filtered);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, selectedMonth, selectedYear, selectedClass]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  // Build per-student summary
  const studentSummary: Record<string, { present: number; absent: number; sick: number; leave: number; total: number }> = {};
  records.forEach(rec => {
    Object.entries(rec.attendance || {}).forEach(([sid, status]) => {
      if (!studentSummary[sid]) studentSummary[sid] = { present: 0, absent: 0, sick: 0, leave: 0, total: 0 };
      studentSummary[sid][status as 'present']++;
      studentSummary[sid].total++;
    });
  });

  const summaryList = Object.entries(studentSummary)
    .map(([sid, data]) => ({
      studentId: sid,
      name: students[sid] || sid,
      ...data,
      percentage: data.total > 0 ? Math.round((data.present / data.total) * 100) : 0,
    }))
    .sort((a, b) => b.percentage - a.percentage);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.monthly-attendance.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.monthly-attendance.subtitle')}</p>
          </div>
          {summaryList.length > 0 && (
            <ReportExportBar
              printableElementId="printable-monthly-attendance"
              filename={`monthly-attendance-${selectedYear}-${selectedMonth + 1}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={summaryList}
              columns={monthlyAttendanceExcelColumns(t)}
            />
          )}
        </div>

        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3 no-print">
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.monthly-attendance.monthLabel')}</label>
            <select value={selectedMonth} onChange={e => setSelectedMonth(Number(e.target.value))}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              {MONTH_KEYS.map((mk, i) => <option key={i} value={i}>{t(`pages.monthly-attendance.${mk}`)}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.monthly-attendance.yearLabel')}</label>
            <select value={selectedYear} onChange={e => setSelectedYear(Number(e.target.value))}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              {[2026, 2025, 2024].map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('class')}</label>
            <select value={selectedClass} onChange={e => setSelectedClass(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="">{t('allClasses')}</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
            </select>
          </div>
        </div>

        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{t('pages.daily-attendance.printMadrasaName')}</h2>
          <p>{t('pages.monthly-attendance.printTitle')} — {t(`pages.monthly-attendance.${MONTH_KEYS[selectedMonth]}`)} {selectedYear}</p>
        </div>

        <div id="printable-monthly-attendance" className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {fetching ? (
            <div className="p-4"><SkeletonList count={6} height="h-10" rounded="rounded-lg" /></div>
          ) : summaryList.length === 0 ? (
            <EmptyState title={t('pages.monthly-attendance.emptyForMonth', { month: t(`pages.monthly-attendance.${MONTH_KEYS[selectedMonth]}`), year: selectedYear })} />
          ) : (
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">#</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('pages.monthly-attendance.colStudentName')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-green-700">{t('pages.monthly-attendance.colPresent')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-red-700">{t('pages.monthly-attendance.colAbsent')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-yellow-700 hidden sm:table-cell">{t('pages.monthly-attendance.colSick')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-blue-700 hidden sm:table-cell">{t('pages.monthly-attendance.colLeave')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('pages.monthly-attendance.colTotalDays')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('pages.monthly-attendance.colPercentage')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {summaryList.map((s, i) => (
                    <tr key={s.studentId} className={`hover:bg-gray-50 group ${s.percentage < 75 ? 'bg-red-50/20' : ''}`}>
                      <td className={`px-4 py-2.5 text-gray-400 text-xs sticky left-0 z-10 group-hover:bg-gray-50 ${s.percentage < 75 ? 'bg-red-50' : 'bg-white'}`}>{i + 1}</td>
                      <td className="px-4 py-2.5 font-medium text-gray-900">{s.name}</td>
                      <td className="px-4 py-2.5 text-center text-green-700 font-semibold">{s.present}</td>
                      <td className="px-4 py-2.5 text-center text-red-600 font-semibold">{s.absent}</td>
                      <td className="px-4 py-2.5 text-center text-yellow-600 hidden sm:table-cell">{s.sick}</td>
                      <td className="px-4 py-2.5 text-center text-blue-600 hidden sm:table-cell">{s.leave}</td>
                      <td className="px-4 py-2.5 text-center text-gray-600 hidden md:table-cell">{s.total}</td>
                      <td className="px-4 py-2.5 text-center">
                        <span className={`text-xs font-bold px-2 py-1 rounded-full ${
                          s.percentage >= 75 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'
                        }`}>
                          {s.percentage}%
                        </span>
                      </td>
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
