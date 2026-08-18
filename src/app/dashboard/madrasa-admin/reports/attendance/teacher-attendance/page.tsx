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
interface Teacher { id: string; name: string; nameBangla?: string; designation?: string; }
interface TeacherAttDoc { teacherId: string; date: string; status: 'present' | 'absent' | 'leave'; }
interface GateLog { teacherId: string; type: 'entry' | 'exit'; date: string; timestamp: unknown; }

interface TeacherStat {
  teacherId: string;
  name: string;
  designation: string;
  workingDays: number;
  present: number;
  absent: number;
  leave: number;
  percentage: number;
  gateEntries: number;
  incompleteGate: number;  // entry without exit
}

function teacherAttendanceExcelColumns(t: (k: string) => string): ExportColumn<TeacherStat>[] {
  return [
    { header: t('pages.teacher-attendance.colName'), accessor: r => r.name },
    { header: t('pages.teacher-attendance.colDesignation'), accessor: r => r.designation },
    { header: t('pages.teacher-attendance.colWorkingDays'), accessor: r => r.workingDays },
    { header: t('pages.teacher-attendance.colPresent'), accessor: r => r.present },
    { header: t('pages.teacher-attendance.colAbsent'), accessor: r => r.absent },
    { header: t('pages.teacher-attendance.colLeave'), accessor: r => r.leave },
    { header: t('pages.teacher-attendance.colPercentage'), accessor: r => r.percentage },
  ];
}

function teacherGateLogExcelColumns(t: (k: string) => string): ExportColumn<TeacherStat>[] {
  return [
    { header: t('pages.teacher-attendance.colName'), accessor: r => r.name },
    { header: t('pages.teacher-attendance.colDesignation'), accessor: r => r.designation },
    { header: t('pages.teacher-attendance.colGateEntries'), accessor: r => r.gateEntries },
    { header: t('pages.teacher-attendance.colIncompleteGate'), accessor: r => r.incompleteGate },
  ];
}

export default function TeacherAttendanceReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [stats, setStats] = useState<TeacherStat[]>([]);
  const [fetching, setFetching] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [activeTab, setActiveTab] = useState<'attendance' | 'gatelog'>('attendance');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const MONTHS = [
    t('pages.teacher-attendance.month1'), t('pages.teacher-attendance.month2'), t('pages.teacher-attendance.month3'), t('pages.teacher-attendance.month4'),
    t('pages.teacher-attendance.month5'), t('pages.teacher-attendance.month6'), t('pages.teacher-attendance.month7'), t('pages.teacher-attendance.month8'),
    t('pages.teacher-attendance.month9'), t('pages.teacher-attendance.month10'), t('pages.teacher-attendance.month11'), t('pages.teacher-attendance.month12'),
  ];

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;

      const [teachSnap, attSnap, gateSnap, setSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.TEACHERS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
        )),
        getDocs(query(collection(db, COLLECTIONS.TEACHER_ATTENDANCE),
          where('madrasahId', '==', userData.madrasahId),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
        )),
        getDocs(query(collection(db, COLLECTIONS.TEACHER_GATE_LOG),
          where('madrasahId', '==', userData.madrasahId),
          where('date', '>=', startDate),
          where('date', '<=', endDate),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
      ]);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }

      const teachMap: Record<string, Teacher> = {};
      teachSnap.docs.forEach(d => { teachMap[d.id] = { id: d.id, ...d.data() } as Teacher; });

      // Tally teacher attendance
      const attTally: Record<string, { present: number; absent: number; leave: number }> = {};
      attSnap.docs.forEach(d => {
        const data = d.data() as TeacherAttDoc;
        if (!attTally[data.teacherId]) attTally[data.teacherId] = { present: 0, absent: 0, leave: 0 };
        if (data.status === 'present') attTally[data.teacherId].present++;
        else if (data.status === 'absent') attTally[data.teacherId].absent++;
        else if (data.status === 'leave') attTally[data.teacherId].leave++;
      });

      // Tally gate log per teacher per date
      const gateByTeacherDate: Record<string, { entries: number; exits: number }> = {};
      gateSnap.docs.forEach(d => {
        const data = d.data() as GateLog;
        const key = `${data.teacherId}_${data.date}`;
        if (!gateByTeacherDate[key]) gateByTeacherDate[key] = { entries: 0, exits: 0 };
        if (data.type === 'entry') gateByTeacherDate[key].entries++;
        else gateByTeacherDate[key].exits++;
      });

      const gateEntries: Record<string, { total: number; incomplete: number }> = {};
      Object.entries(gateByTeacherDate).forEach(([key, val]) => {
        const tid = key.split('_')[0];
        if (!gateEntries[tid]) gateEntries[tid] = { total: 0, incomplete: 0 };
        gateEntries[tid].total += val.entries;
        if (val.entries > val.exits) gateEntries[tid].incomplete++;
      });

      const result: TeacherStat[] = Object.values(teachMap).map(tc => {
        const att = attTally[tc.id] || { present: 0, absent: 0, leave: 0 };
        const total = att.present + att.absent + att.leave;
        const gate  = gateEntries[tc.id] || { total: 0, incomplete: 0 };
        return {
          teacherId: tc.id,
          name: tc.nameBangla || tc.name,
          designation: tc.designation || '—',
          workingDays: total,
          present: att.present,
          absent: att.absent,
          leave: att.leave,
          percentage: total > 0 ? Math.round((att.present / total) * 100) : 0,
          gateEntries: gate.total,
          incompleteGate: gate.incomplete,
        };
      });

      result.sort((a, b) => b.percentage - a.percentage);
      setStats(result);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear]);

  useEffect(() => { fetchData(); }, [fetchData]);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.teacher-attendance.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.teacher-attendance.subtitle')}</p>
          </div>
          {stats.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-teacher-attendance"
                filename={`teacher-attendance-${activeTab}-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={stats}
                columns={activeTab === 'attendance' ? teacherAttendanceExcelColumns(t) : teacherGateLogExcelColumns(t)}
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
          <button onClick={fetchData}
            className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060]">
            {t('pages.teacher-attendance.viewReportButton')}
          </button>
        </div>

        {/* Tabs */}
        <div className="flex border-b border-gray-200 print:hidden">
          {(['attendance', 'gatelog'] as const).map(tab => (
            <button key={tab} onClick={() => setActiveTab(tab)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors
                ${activeTab === tab ? 'border-[#1B4F72] text-[#1B4F72]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
              {tab === 'attendance' ? t('pages.teacher-attendance.tabAttendance') : t('pages.teacher-attendance.tabGateLog')}
            </button>
          ))}
        </div>

        {fetching ? (
          <SkeletonList count={4} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : stats.length === 0 ? (
          <EmptyState title={t('noRecords')} />
        ) : activeTab === 'attendance' ? (
          <div id="printable-teacher-attendance" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.teacher-attendance.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.teacher-attendance.colDesignation')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.teacher-attendance.colWorkingDays')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.teacher-attendance.colPresent')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.teacher-attendance.colAbsent')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.teacher-attendance.colLeave')}</th>
                  <th className="px-4 py-3 text-center">{t('pages.teacher-attendance.colPercentage')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {stats.map((s, i) => (
                  <tr key={s.teacherId} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{s.name}</td>
                    <td className="px-4 py-3 text-gray-600">{s.designation}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{s.workingDays}</td>
                    <td className="px-4 py-3 text-right text-green-700 font-medium">{s.present}</td>
                    <td className="px-4 py-3 text-right text-red-600">{s.absent}</td>
                    <td className="px-4 py-3 text-right text-blue-600">{s.leave}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`text-xs font-bold px-2 py-1 rounded-full
                        ${s.percentage >= 75 ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                        {s.percentage}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div id="printable-teacher-attendance" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.teacher-attendance.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.teacher-attendance.colDesignation')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.teacher-attendance.colGateEntries')}</th>
                  <th className="px-4 py-3 text-center">{t('pages.teacher-attendance.colIncompleteGateHeader')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {stats.map((s, i) => (
                  <tr key={s.teacherId} className={`hover:bg-gray-50 group ${s.incompleteGate > 0 ? 'bg-yellow-50' : ''}`}>
                    <td className={`px-4 py-3 text-gray-500 sticky left-0 z-10 group-hover:bg-gray-50 ${s.incompleteGate > 0 ? 'bg-yellow-50' : 'bg-white'}`}>{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{s.name}</td>
                    <td className="px-4 py-3 text-gray-600">{s.designation}</td>
                    <td className="px-4 py-3 text-right text-gray-700">{s.gateEntries}</td>
                    <td className="px-4 py-3 text-center">
                      {s.incompleteGate > 0 ? (
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-yellow-100 text-yellow-700">
                          {t('pages.teacher-attendance.incompleteDays', { n: s.incompleteGate })}
                        </span>
                      ) : (
                        <span className="text-xs text-green-600">{t('pages.teacher-attendance.completeLabel')}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 text-xs text-gray-500 border-t bg-yellow-50">
              {t('pages.teacher-attendance.gateLogNote')}
            </div>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
