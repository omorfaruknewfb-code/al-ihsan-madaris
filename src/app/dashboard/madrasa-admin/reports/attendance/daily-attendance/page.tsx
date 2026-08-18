'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';
import { Search } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

interface AttRecord {
  classId: string;
  className?: string;
  date: string;
  attendance: Record<string, 'present' | 'absent' | 'sick' | 'leave'>;
}

const STATUS_KEY: Record<string, string> = {
  present: 'statusPresent', absent: 'statusAbsent', sick: 'statusSick', leave: 'statusLeave',
};

interface DailyAttendanceRow {
  className: string;
  studentName: string;
  status: string;
}

function dailyAttendanceExcelColumns(t: (k: string) => string): ExportColumn<DailyAttendanceRow>[] {
  return [
    { header: t('pages.daily-attendance.colClass'), accessor: r => r.className },
    { header: t('pages.daily-attendance.colStudentName'), accessor: r => r.studentName },
    { header: t('pages.daily-attendance.colStatus'), accessor: r => STATUS_KEY[r.status] ? t(`pages.daily-attendance.${STATUS_KEY[r.status]}`) : r.status },
  ];
}

export default function DailyAttendanceReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [classes, setClasses] = useState<Array<{ id: string; nameBangla?: string; name: string }>>([]);
  const [records, setRecords] = useState<AttRecord[]>([]);
  const [students, setStudents] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(true);
  const [filterClass, setFilterClass] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.CLASSES),
      where('madrasahId', '==', userData.madrasahId),
      where('status', '==', 'active')
    )).then(snap => setClasses(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Array<{ id: string; nameBangla?: string; name: string }>));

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
      const [attSnap, studSnap] = await Promise.all([
        getDocs(query(collection(db, COLLECTIONS.STUDENT_ATTENDANCE),
          where('madrasahId', '==', userData.madrasahId),
          where('date', '==', selectedDate),
          where('status', '==', 'active')
        )),
        getDocs(query(collection(db, COLLECTIONS.STUDENTS),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active')
        )),
      ]);
      // Build studentId → name map
      const nameMap: Record<string, string> = {};
      studSnap.docs.forEach(d => {
        const data = d.data();
        nameMap[d.id] = data.nameBangla || data.name || d.id;
      });
      setStudents(nameMap);
      setRecords(attSnap.docs.map(d => ({ ...d.data() } as AttRecord)));
    } finally { setFetching(false); }
  }, [userData?.madrasahId, selectedDate]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const filtered = filterClass
    ? records.filter(r => r.classId === filterClass)
    : records;

  // Summary counts across all filtered records
  const summary = filtered.reduce((acc, rec) => {
    Object.values(rec.attendance || {}).forEach(s => {
      acc[s] = (acc[s] || 0) + 1;
    });
    return acc;
  }, {} as Record<string, number>);

  const getClassName = (classId: string) =>
    classes.find(c => c.id === classId)?.nameBangla ||
    classes.find(c => c.id === classId)?.name || classId;

  // Excel/CSV-এর জন্য সব ক্লাসের entries একটা flat row list-এ combine করা হচ্ছে
  const exportRows: DailyAttendanceRow[] = filtered.flatMap(rec =>
    Object.entries(rec.attendance || {}).map(([studentId, status]) => ({
      className: getClassName(rec.classId),
      studentName: students[studentId] || studentId,
      status,
    }))
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.daily-attendance.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.daily-attendance.subtitle')}</p>
          </div>
          {exportRows.length > 0 && (
            <ReportExportBar
              printableElementId="printable-daily-attendance"
              filename={`daily-attendance-${selectedDate}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={exportRows}
              columns={dailyAttendanceExcelColumns(t)}
            />
          )}
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3 no-print">
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.daily-attendance.dateLabel')}</label>
            <input
              type="date"
              value={selectedDate}
              max={new Date().toISOString().split('T')[0]}
              onChange={e => setSelectedDate(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('class')}</label>
            <select
              value={filterClass}
              onChange={e => setFilterClass(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
            >
              <option value="">{t('allClasses')}</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.nameBangla || c.name}</option>)}
            </select>
          </div>
        </div>

        {/* Print Header (hidden on screen) */}
        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{t('pages.daily-attendance.printMadrasaName')}</h2>
          <p className="text-base">{t('pages.daily-attendance.printSubtitle')}</p>
          <p className="text-sm">{t('pages.daily-attendance.dateLabel')}: {selectedDate}</p>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { key: 'present', label: t('pages.daily-attendance.statusPresent'), color: 'bg-green-100 text-green-700' },
            { key: 'absent', label: t('pages.daily-attendance.statusAbsent'), color: 'bg-red-100 text-red-700' },
            { key: 'sick', label: t('pages.daily-attendance.statusSick'), color: 'bg-yellow-100 text-yellow-700' },
            { key: 'leave', label: t('pages.daily-attendance.statusLeave'), color: 'bg-blue-100 text-blue-700' },
          ].map(item => (
            <div key={item.key} className={`rounded-xl p-4 ${item.color}`}>
              <p className="text-2xl font-bold">{summary[item.key] || 0}</p>
              <p className="text-sm mt-0.5">{item.label}</p>
            </div>
          ))}
        </div>

        {/* Detail Table */}
        {fetching ? (
          <SkeletonList count={4} height="h-12" rounded="rounded-xl" />
        ) : filtered.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-100">
            <EmptyState icon={Search} title={t('pages.daily-attendance.emptyForDate', { date: selectedDate })} />
          </div>
        ) : (
          <div id="printable-daily-attendance" className="space-y-4">
            {filtered.map((rec, ri) => {
              const entries = Object.entries(rec.attendance || {});
              const counts = entries.reduce((a, [, s]) => { a[s] = (a[s] || 0) + 1; return a; }, {} as Record<string, number>);
              return (
                <div key={ri} className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
                  <div className="px-5 py-3 border-b border-gray-100 flex items-center justify-between bg-gray-50">
                    <span className="font-semibold text-gray-900">{getClassName(rec.classId)}</span>
                    <div className="flex gap-3 text-xs">
                      <span className="text-green-600">{t('pages.daily-attendance.statusPresent')}: {counts.present || 0}</span>
                      <span className="text-red-600">{t('pages.daily-attendance.statusAbsent')}: {counts.absent || 0}</span>
                      <span className="text-gray-500">{t('totalCount')}: {entries.length}</span>
                    </div>
                  </div>
                  <div className="table-wrapper">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b border-gray-100">
                          <th className="text-left px-4 py-2.5 font-medium text-gray-600 sticky left-0 z-10 bg-gray-50">{t('pages.daily-attendance.colStudentName')}</th>
                          <th className="text-center px-4 py-2.5 font-medium text-gray-600">{t('pages.daily-attendance.colStatus')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-50">
                        {entries.map(([studentId, status]) => (
                          <tr key={studentId} className="hover:bg-gray-50 group">
                            <td className="px-4 py-2.5 text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">
                              {students[studentId] || studentId}
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                                status === 'present' ? 'bg-green-100 text-green-700' :
                                status === 'absent' ? 'bg-red-100 text-red-700' :
                                status === 'sick' ? 'bg-yellow-100 text-yellow-700' :
                                'bg-blue-100 text-blue-700'
                              }`}>
                                {STATUS_KEY[status] ? t(`pages.daily-attendance.${STATUS_KEY[status]}`) : status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
