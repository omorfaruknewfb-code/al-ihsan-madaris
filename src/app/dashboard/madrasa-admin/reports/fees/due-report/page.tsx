'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db, auth } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { AlertTriangle, MessageSquare } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

interface DueRecord {
  id?: string;
  studentId?: string;
  studentName: string;
  studentClass?: string;
  feeMonth: string;
  feeYear: string;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: 'partial' | 'unpaid';
  paymentDate?: string;
}

function dueReportExcelColumns(t: (k: string) => string): ExportColumn<DueRecord>[] {
  return [
    { header: t('pages.due-report.colStudentName'), accessor: r => r.studentName },
    { header: t('pages.due-report.colClass'), accessor: r => r.studentClass || '—' },
    { header: t('pages.due-report.colMonth'), accessor: r => r.feeMonth },
    { header: t('pages.due-report.colYear'), accessor: r => r.feeYear },
    { header: t('pages.due-report.colTotal'), accessor: r => r.totalAmount || 0 },
    { header: t('pages.due-report.colPaid'), accessor: r => r.paidAmount || 0 },
    { header: t('pages.due-report.colDue'), accessor: r => r.dueAmount || 0 },
    { header: t('pages.due-report.colStatus'), accessor: r => (r.paymentStatus === 'partial' ? t('pages.due-report.statusPartial') : t('pages.due-report.statusUnpaid')) },
  ];
}

export default function DueReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const { showToast } = useToast();
  const [records, setRecords] = useState<DueRecord[]>([]);
  const [fetching, setFetching] = useState(true);
  const [filterYear, setFilterYear] = useState(new Date().getFullYear().toString());
  const [sortBy, setSortBy] = useState<'name' | 'amount'>('amount');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sendingReminder, setSendingReminder] = useState(false);

  const fetchReport = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [snap, setSnap] = await Promise.all([
        getDocs(query(
          collection(db, COLLECTIONS.STUDENT_FEES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
          where('feeYear', '==', filterYear),
          where('paymentStatus', 'in', ['partial', 'unpaid']),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
      ]);
      const due = snap.docs
        .map(d => ({ id: d.id, ...d.data() } as DueRecord))
        .filter(r => r.paymentStatus === 'partial' || r.paymentStatus === 'unpaid')
        .filter(r => !filterYear || r.feeYear === filterYear);
      setRecords(due);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally { setFetching(false); }
  }, [userData?.madrasahId, filterYear]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const sorted = [...records].sort((a, b) =>
    sortBy === 'amount'
      ? (b.dueAmount || 0) - (a.dueAmount || 0)
      : (a.studentName || '').localeCompare(b.studentName || '')
  );

  const totalDue = records.reduce((s, r) => s + (r.dueAmount || 0), 0);

  const toggleSelect = (studentId: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId); else next.add(studentId);
      return next;
    });
  };

  const toggleSelectAll = () => {
    const withId = sorted.filter(r => r.studentId).map(r => r.studentId!);
    setSelectedIds(prev => (prev.size === withId.length ? new Set() : new Set(withId)));
  };

  const handleSendReminder = async () => {
    if (selectedIds.size === 0 || !userData?.madrasahId) return;
    setSendingReminder(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const res = await fetch('/api/fees/send-reminder', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
        },
        body: JSON.stringify({ studentIds: Array.from(selectedIds) }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || t('pages.due-report.reminderError'));
      showToast('success', t('pages.due-report.reminderSuccess', { count: body.sent ?? 0 }));
      setSelectedIds(new Set());
    } catch (e) {
      const msg = e instanceof Error ? e.message : t('pages.due-report.reminderError');
      showToast('error', msg);
    } finally {
      setSendingReminder(false);
    }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.due-report.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.due-report.subtitle')}</p>
          </div>
          {sorted.length > 0 && (
            <ReportExportBar
              printableElementId="printable-due-report"
              filename={`due-report-${filterYear}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={sorted}
              columns={dueReportExcelColumns(t)}
            />
          )}
        </div>

        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3 no-print">
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.due-report.yearLabel')}</label>
            <select value={filterYear} onChange={e => setFilterYear(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              {['2026', '2025', '2024'].map(y => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.due-report.sortLabel')}</label>
            <select value={sortBy} onChange={e => setSortBy(e.target.value as 'name' | 'amount')}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="amount">{t('pages.due-report.sortByAmount')}</option>
              <option value="name">{t('pages.due-report.sortByName')}</option>
            </select>
          </div>
        </div>

        {/* Alert Banner */}
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap no-print">
          <div className="flex items-center gap-3">
            <AlertTriangle size={20} className="text-red-500 flex-shrink-0" />
            <div>
              <p className="text-sm font-semibold text-red-800">
                {t('pages.due-report.totalDueLabel', { amount: totalDue.toLocaleString() })}
              </p>
              <p className="text-xs text-red-600">{t('pages.due-report.recordsWithDue', { count: records.length })}</p>
            </div>
          </div>
          {selectedIds.size > 0 && (
            <button
              onClick={handleSendReminder}
              disabled={sendingReminder}
              className="flex items-center gap-1.5 bg-[#1B4F72] text-white text-sm font-medium px-4 py-2.5 rounded-lg hover:bg-[#154066] disabled:opacity-50 transition-colors"
            >
              <MessageSquare size={15} />
              {sendingReminder
                ? t('pages.due-report.reminderSending')
                : t('pages.due-report.reminderButton', { count: selectedIds.size })}
            </button>
          )}
        </div>

        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{t('pages.due-report.brandFallback')}</h2>
          <p>{t('pages.due-report.printTitle')} | {filterYear}</p>
          <p className="font-bold mt-1">{t('pages.due-report.totalDueLabel', { amount: totalDue.toLocaleString() })}</p>
        </div>

        <div id="printable-due-report" className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
          {fetching ? (
            <div className="p-4"><SkeletonList count={5} height="h-10" rounded="rounded-lg" /></div>
          ) : (
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-red-50 border-b border-red-100">
                    <th className="px-3 py-3 no-print">
                      <input
                        type="checkbox"
                        checked={selectedIds.size > 0 && selectedIds.size === sorted.filter(r => r.studentId).length}
                        onChange={toggleSelectAll}
                        aria-label={t('pages.due-report.selectAllAria')}
                        className="w-4 h-4 rounded border-gray-300"
                      />
                    </th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-red-50">#</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('pages.due-report.colStudentName')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('pages.due-report.colClass')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('pages.due-report.colMonth')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.due-report.colTotal')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.due-report.colPaid')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-red-700">{t('pages.due-report.colDue')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('pages.due-report.colStatus')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {sorted.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-0">
                        <EmptyState title={t('pages.due-report.noDueRecords')} compact />
                      </td>
                    </tr>
                  ) : sorted.map((r, i) => (
                    <tr key={r.id || i} className="hover:bg-red-50/30 group">
                      <td className="px-3 py-3 no-print">
                        {r.studentId && (
                          <input
                            type="checkbox"
                            checked={selectedIds.has(r.studentId)}
                            onChange={() => toggleSelect(r.studentId!)}
                            aria-label={t('pages.due-report.selectStudentAria', { name: r.studentName })}
                            className="w-4 h-4 rounded border-gray-300"
                          />
                        )}
                      </td>
                      <td className="px-4 py-3 text-gray-400 text-xs sticky left-0 z-10 bg-white group-hover:bg-red-50">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{r.studentName}</td>
                      <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{r.studentClass || '—'}</td>
                      <td className="px-4 py-3 text-gray-600 hidden md:table-cell">{r.feeMonth} {r.feeYear}</td>
                      <td className="px-4 py-3 text-right">৳{(r.totalAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right text-green-700">৳{(r.paidAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right font-bold text-red-600">৳{(r.dueAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          r.paymentStatus === 'partial' ? 'bg-yellow-100 text-yellow-700' : 'bg-red-100 text-red-700'
                        }`}>
                          {r.paymentStatus === 'partial' ? t('pages.due-report.statusPartial') : t('pages.due-report.statusUnpaid')}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
                {sorted.length > 0 && (
                  <tfoot>
                    <tr className="bg-red-50 border-t-2 border-red-200 font-bold">
                      <td className="no-print" />
                      <td colSpan={6} className="px-4 py-3 text-gray-900 sticky left-0 z-10 bg-red-50">{t('pages.due-report.totalRowLabel', { count: sorted.length })}</td>
                      <td className="px-4 py-3 text-right text-red-700">৳{totalDue.toLocaleString()}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      </div>
    </DashboardLayout>
  );
}
