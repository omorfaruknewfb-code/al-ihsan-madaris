'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonList } from '@/components/ui/Skeleton';
import { TrendingUp } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';

interface FeeRecord {
  id?: string;
  studentName: string;
  studentClass?: string;
  feeMonth: string;
  feeYear: string;
  totalAmount: number;
  paidAmount: number;
  dueAmount: number;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
  paymentMethod: string;
  paymentDate: string;
  receiptNumber?: string;
}

function getMethodLabel(t: (k: string) => string, method: string): string {
  const keys: Record<string, string> = {
    cash: 'pages.fee-collection.methodCash',
    bkash: 'pages.fee-collection.methodBkash',
    nagad: 'pages.fee-collection.methodNagad',
    bank: 'pages.fee-collection.methodBank',
  };
  return keys[method] ? t(keys[method]) : method;
}

function getPaymentStatusLabel(t: (k: string) => string, status: FeeRecord['paymentStatus']): string {
  if (status === 'paid') return t('pages.fee-collection.statusPaid');
  if (status === 'partial') return t('pages.fee-collection.statusPartial');
  return t('pages.fee-collection.statusUnpaid');
}

function feeCollectionExcelColumns(t: (k: string) => string): ExportColumn<FeeRecord>[] {
  return [
    { header: t('pages.fee-collection.colStudentName'), accessor: r => r.studentName },
    { header: t('pages.fee-collection.colClass'), accessor: r => r.studentClass || '—' },
    { header: t('pages.fee-collection.colMonth'), accessor: r => r.feeMonth },
    { header: t('pages.fee-collection.colYear'), accessor: r => r.feeYear },
    { header: t('pages.fee-collection.colTotalTk'), accessor: r => r.totalAmount || 0 },
    { header: t('pages.fee-collection.colPaidTk'), accessor: r => r.paidAmount || 0 },
    { header: t('pages.fee-collection.colDueTk'), accessor: r => r.dueAmount || 0 },
    { header: t('pages.fee-collection.colStatus'), accessor: r => getPaymentStatusLabel(t, r.paymentStatus) },
    { header: t('pages.fee-collection.colMethod'), accessor: r => getMethodLabel(t, r.paymentMethod) },
    { header: t('pages.fee-collection.colDate'), accessor: r => r.paymentDate },
    { header: t('pages.fee-collection.colReceiptNo'), accessor: r => r.receiptNumber || '—' },
  ];
}

export default function FeeCollectionReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [records, setRecords] = useState<FeeRecord[]>([]);
  const [fetching, setFetching] = useState(true);
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().split('T')[0];
  });
  const [toDate, setToDate] = useState(new Date().toISOString().split('T')[0]);
  const [filterStatus, setFilterStatus] = useState('all');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});

  const fetchReport = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [snap, setSnap] = await Promise.all([
        getDocs(query(
          collection(db, COLLECTIONS.STUDENT_FEES),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
          where('paymentDate', '>=', fromDate),
          where('paymentDate', '<=', toDate),
        )),
        getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId))),
      ]);
      let data = snap.docs.map(d => ({ id: d.id, ...d.data() })) as FeeRecord[];
      // Client-side date filter
      data = data.filter(r => {
        if (!r.paymentDate) return true;
        return r.paymentDate >= fromDate && r.paymentDate <= toDate;
      });
      setRecords(data);
      if (setSnap.docs.length > 0) {
        setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
      }
    } finally { setFetching(false); }
  }, [userData?.madrasahId, fromDate, toDate]);

  useEffect(() => { fetchReport(); }, [fetchReport]);

  const filtered = filterStatus === 'all'
    ? records
    : records.filter(r => r.paymentStatus === filterStatus);

  const totalPaid = filtered.reduce((s, r) => s + (r.paidAmount || 0), 0);
  const totalDue = filtered.reduce((s, r) => s + (r.dueAmount || 0), 0);
  const totalAmount = filtered.reduce((s, r) => s + (r.totalAmount || 0), 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.fee-collection.title')}</h1>
            <p className="text-sm text-gray-500 mt-0.5">{t('pages.fee-collection.subtitle')}</p>
          </div>
          {filtered.length > 0 && (
            <ReportExportBar
              printableElementId="printable-fee-collection"
              filename={`fee-collection-${fromDate}-${toDate}`}
              madrasaNameBangla={settings.nameBangla || settings.name}
              madrasaAddress={settings.address}
              logoDataUrl={settings.logo}
              printedBy={userData?.name}
              rows={filtered}
              columns={feeCollectionExcelColumns(t)}
            />
          )}
        </div>

        {/* Filters */}
        <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100 flex flex-wrap gap-3 no-print">
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.fee-collection.fromDateLabel')}</label>
            <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.fee-collection.toDateLabel')}</label>
            <input type="date" value={toDate} onChange={e => setToDate(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">{t('pages.fee-collection.statusLabel')}</label>
            <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
              <option value="all">{t('pages.fee-collection.statusAll')}</option>
              <option value="paid">{t('pages.fee-collection.statusPaid')}</option>
              <option value="partial">{t('pages.fee-collection.statusPartial')}</option>
              <option value="unpaid">{t('pages.fee-collection.statusUnpaid')}</option>
            </select>
          </div>
        </div>

        {/* Print Header */}
        <div className="hidden print-header text-center mb-4">
          <h2 className="text-xl font-bold">{settings.nameBangla || settings.name || t('pages.fee-collection.brandFallback')}</h2>
          <p>{t('pages.fee-collection.printSubtitle', { from: fromDate, to: toDate })}</p>
        </div>

        <div id="printable-fee-collection">
          {/* Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-white rounded-xl p-4 border border-gray-100 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-blue-100 rounded-lg flex items-center justify-center">
                  <TrendingUp size={18} className="text-blue-600" />
                </div>
                <div>
                  <p className="text-xs text-gray-500">{t('pages.fee-collection.totalBillLabel')}</p>
                  <p className="text-lg font-bold text-gray-900">৳{totalAmount.toLocaleString()}</p>
                </div>
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 border border-green-200 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-green-100 rounded-lg flex items-center justify-center">
                  <TrendingUp size={18} className="text-green-600" />
                </div>
                <div>
                  <p className="text-xs text-gray-500">{t('pages.fee-collection.collectedLabel')}</p>
                  <p className="text-lg font-bold text-green-700">৳{totalPaid.toLocaleString()}</p>
                </div>
              </div>
            </div>
            <div className="bg-white rounded-xl p-4 border border-red-200 shadow-sm">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 bg-red-100 rounded-lg flex items-center justify-center">
                  <TrendingUp size={18} className="text-red-600" />
                </div>
                <div>
                  <p className="text-xs text-gray-500">{t('pages.fee-collection.dueLabel')}</p>
                  <p className="text-lg font-bold text-red-700">৳{totalDue.toLocaleString()}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Table */}
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden mt-4">
          {fetching ? (
            <div className="p-4"><SkeletonList count={5} height="h-10" rounded="rounded-lg" /></div>
          ) : (
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('pages.fee-collection.colStudentName')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('pages.fee-collection.colMonthYear')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.fee-collection.colTotal')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('pages.fee-collection.colPaid')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('pages.fee-collection.colDue')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('pages.fee-collection.colStatus')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('pages.fee-collection.colMethod')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('pages.fee-collection.colReceiptNo')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-0">
                        <EmptyState title={t('pages.fee-collection.noRecordsInPeriod')} compact />
                      </td>
                    </tr>
                  ) : filtered.map((r, i) => (
                    <tr key={r.id || i} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{r.studentName}</td>
                      <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{r.feeMonth} {r.feeYear}</td>
                      <td className="px-4 py-3 text-right">৳{(r.totalAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right text-green-700 font-medium">৳{(r.paidAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-right text-red-600 hidden md:table-cell">৳{(r.dueAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                          r.paymentStatus === 'paid' ? 'bg-green-100 text-green-700' :
                          r.paymentStatus === 'partial' ? 'bg-yellow-100 text-yellow-700' :
                          'bg-red-100 text-red-700'
                        }`}>
                          {getPaymentStatusLabel(t, r.paymentStatus)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-600 hidden lg:table-cell">{getMethodLabel(t, r.paymentMethod)}</td>
                      <td className="px-4 py-3 text-gray-400 text-xs hidden lg:table-cell">{r.receiptNumber || '—'}</td>
                    </tr>
                  ))}
                </tbody>
                {filtered.length > 0 && (
                  <tfoot>
                    <tr className="bg-gray-50 border-t-2 border-gray-200 font-semibold">
                      <td className="px-4 py-3 text-gray-900 sticky left-0 z-10 bg-gray-50" colSpan={2}>{t('pages.fee-collection.totalRowLabel', { count: filtered.length })}</td>
                      <td className="px-4 py-3 text-right">৳{totalAmount.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right text-green-700">৳{totalPaid.toLocaleString()}</td>
                      <td className="px-4 py-3 text-right text-red-600 hidden md:table-cell">৳{totalDue.toLocaleString()}</td>
                      <td colSpan={3} />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
