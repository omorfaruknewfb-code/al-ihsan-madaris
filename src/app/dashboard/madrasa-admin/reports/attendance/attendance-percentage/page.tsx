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
  total: number;
  present: number;
  absent: number;
  sick: number;
  leave: number;
  percentage: number;
}

function attendancePercentageExcelColumns(t: (k: string) => string, classes: Record<string, string>): ExportColumn<StudentStat>[] {
  return [
    { header: t('pages.attendance-percentage.colName'), accessor: r => r.name },
    { header: t('pages.attendance-percentage.colClass'), accessor: r => classes[r.classId] || '—' },
    { header: t('pages.attendance-percentage.colTotalDays'), accessor: r => r.total },
    { header: t('pages.attendance-percentage.colPresent'), accessor: r => r.present },
    { header: t('pages.attendance-percentage.colAbsent'), accessor: r => r.absent },
    { header: t('pages.attendance-percentage.colSick'), accessor: r => r.sick },
    { header: t('pages.attendance-percentage.colLeave'), accessor: r => r.leave },
    { header: t('pages.attendance-percentage.colPercentage'), accessor: r => r.percentage },
  ];
}

export default function AttendancePercentageReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [stats, setStats] = useState<StudentStat[]>([]);
  const [classes, setClasses] = useState<Record<string, string>>({});
  const [classList, setClassList] = useState<Array<{ id: string; nameBangla?: string; name: string }>>([]);
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterClass, setFilterClass] = useState('');
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  // M03 threshold default 75%
  const [threshold, setThreshold] = useState(75);
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const MONTHS = [
    t('pages.attendance-percentage.month1'), t('pages.attendance-percentage.month2'), t('pages.attendance-percentage.month3'), t('pages.attendance-percentage.month4'),
    t('pages.attendance-percentage.month5'), t('pages.attendance-percentage.month6'), t('pages.attendance-percentage.month7'), t('pages.attendance-percentage.month8'),
    t('pages.attendance-percentage.month9'), t('pages.attendance-percentage.month10'), t('pages.attendance-percentage.month11'), t('pages.attendance-percentage.month12'),
  ];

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
      const classArr: Array<{ id: string; nameBangla?: string; name: string }> = [];
      classSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name: string };
        classMap[d.id] = data.nameBangla || data.name;
        classArr.push({ id: d.id, ...data });
      });
      setClasses(classMap);
      setClassList(classArr);

      const studMap: Record<string, { name: string; classId: string }> = {};
      studSnap.docs.forEach(d => {
        const data = d.data() as { nameBangla?: string; name?: string; classId?: string };
        studMap[d.id] = { name: data.nameBangla || data.name || d.id, classId: data.classId || '' };
      });

      // Tally attendance per student
      const tally: Record<string, { total: number; present: number; absent: number; sick: number; leave: number; classId: string }> = {};
      attSnap.docs.forEach(d => {
        const data = d.data() as AttDoc;
        Object.entries(data.attendance || {}).forEach(([sid, status]) => {
          if (!tally[sid]) tally[sid] = { total: 0, present: 0, absent: 0, sick: 0, leave: 0, classId: data.classId };
          tally[sid].total++;
          if (status === 'present') tally[sid].present++;
          else if (status === 'absent') tally[sid].absent++;
          else if (status === 'sick') tally[sid].sick++;
          else if (status === 'leave') tally[sid].leave++;
        });
      });

      const result: StudentStat[] = Object.entries(tally).map(([sid, t]) => ({
        studentId: sid,
        name: studMap[sid]?.name || sid,
        classId: studMap[sid]?.classId || t.classId,
        total: t.total,
        present: t.present,
        absent: t.absent,
        sick: t.sick,
        leave: t.leave,
        percentage: t.total > 0 ? Math.round((t.present / t.total) * 100) : 0,
      }));

      result.sort((a, b) => a.percentage - b.percentage);
      setStats(result);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = stats.filter(s => {
    const matchSearch = !search || s.name.toLowerCase().includes(search.toLowerCase());
    const matchClass  = !filterClass || s.classId === filterClass;
    return matchSearch && matchClass;
  });

  const pctColor = (pct: number) => {
    if (pct >= threshold) return 'text-green-700 bg-green-100';
    if (pct >= threshold - 10) return 'text-yellow-700 bg-yellow-100';
    return 'text-red-700 bg-red-100';
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.attendance-percentage.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.attendance-percentage.subtitle')}</p>
          </div>
          {filtered.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-attendance-percentage"
                filename={`attendance-percentage-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={filtered}
                columns={attendancePercentageExcelColumns(t, classes)}
              />
            </div>
          )}
        </div>

        {/* Controls */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <select value={selectedMonth} onChange={e => setSelectedMonth(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {MONTHS.map((m, i) => <option key={i} value={i}>{m}</option>)}
          </select>
          <select value={selectedYear} onChange={e => setSelectedYear(Number(e.target.value))}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            {[2024,2025,2026,2027].map(y => <option key={y} value={y}>{y}</option>)}
          </select>
          <select value={filterClass} onChange={e => setFilterClass(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
            <option value="">{t('allClasses')}</option>
            {classList.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
          </select>
          <div className="relative">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input value={search} onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.attendance-percentage.searchPlaceholder')}
              className="pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
          </div>
          <div className="flex items-center gap-2 text-sm text-gray-600">
            <span>{t('pages.attendance-percentage.thresholdLabel')}</span>
            <input type="number" value={threshold} onChange={e => setThreshold(Number(e.target.value))}
              min={0} max={100}
              className="w-16 px-2 py-2 border border-gray-300 rounded-lg text-sm text-center" />
            <span>%</span>
          </div>
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.attendance-percentage.viewReportButton')}
          </button>
        </div>

        {/* Summary */}
        {stats.length > 0 && (
          <div className="grid grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-green-200 p-4 text-center">
              <p className="text-2xl font-bold text-green-700">{stats.filter(s => s.percentage >= threshold).length}</p>
              <p className="text-xs text-gray-500">{t('pages.attendance-percentage.statAtOrAbove', { threshold })}</p>
            </div>
            <div className="bg-white rounded-xl border border-red-200 p-4 text-center">
              <p className="text-2xl font-bold text-red-700">{stats.filter(s => s.percentage < threshold).length}</p>
              <p className="text-xs text-gray-500">{t('pages.attendance-percentage.statBelow', { threshold })}</p>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-4 text-center">
              <p className="text-2xl font-bold text-gray-900">
                {stats.length > 0 ? Math.round(stats.reduce((s, r) => s + r.percentage, 0) / stats.length) : 0}%
              </p>
              <p className="text-xs text-gray-500">{t('pages.attendance-percentage.statAvgAttendance')}</p>
            </div>
          </div>
        )}

        {/* Table */}
        {fetching ? (
          <SkeletonList count={5} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : filtered.length === 0 ? (
          <EmptyState title={stats.length === 0 ? t('pages.attendance-percentage.noDataMonth') : t('noRecords')} />
        ) : (
          <div id="printable-attendance-percentage" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.attendance-percentage.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.attendance-percentage.colClass')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.attendance-percentage.colTotalDays')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.attendance-percentage.colPresent')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.attendance-percentage.colAbsent')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.attendance-percentage.colSick')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.attendance-percentage.colLeave')}</th>
                  <th className="px-4 py-3 text-center">{t('pages.attendance-percentage.colPercentage')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((s, i) => (
                  <tr key={s.studentId} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{s.name}</td>
                    <td className="px-4 py-3 text-gray-600">{classes[s.classId] || '—'}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{s.total}</td>
                    <td className="px-4 py-3 text-right text-green-700 font-medium">{s.present}</td>
                    <td className="px-4 py-3 text-right text-red-600">{s.absent}</td>
                    <td className="px-4 py-3 text-right text-yellow-600">{s.sick}</td>
                    <td className="px-4 py-3 text-right text-blue-600">{s.leave}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-xs font-bold px-2 py-1 rounded-full ${pctColor(s.percentage)}`}>
                        {s.percentage}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t">
              {t('pages.attendance-percentage.footerSummary', { count: filtered.length, month: MONTHS[selectedMonth], year: selectedYear })}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
