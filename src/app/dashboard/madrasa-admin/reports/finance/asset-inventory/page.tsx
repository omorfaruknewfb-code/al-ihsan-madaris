'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, Package, AlertTriangle } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { getAggregateCount } from '@/lib/stats';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// Blueprint R04 — এই report-এ fromDate/toDate filter client-side-only (query
// constraint না), তাই asset কেনার সম্পূর্ণ ইতিহাস (বছরের পর বছর) সবসময় পুরোটাই
// fetch হয় date filter যাই হোক না কেন। নিরাপত্তা cap + accurate total যোগ করা হলো।
const SAFETY_CAP = 1000;

// Blueprint M21/R28 — কোনো আলাদা "assets" collection v1.0-এ সংজ্ঞায়িত নেই।
// Asset/সম্পদ-জাতীয় ব্যয় (আসবাবপত্র ইত্যাদি) ইতিমধ্যে accounts_expense (T28)-এ
// EXPENSE_CATEGORIES-এর মাধ্যমে capture হয় (accounts/page.tsx দেখুন)। এই রিপোর্ট
// সেই category-ভিত্তিক ব্যয়গুলো থেকেই সম্পদ তালিকা তৈরি করে — নতুন collection
// না বানিয়ে বিদ্যমান ডেটা থেকে রিপোর্ট জেনারেট করা Blueprint-সম্মত পদ্ধতি।
const ASSET_CATEGORIES = ['আসবাবপত্র', 'শিক্ষা উপকরণ'];

interface ExpenseDoc {
  id: string;
  category: string;
  description: string;
  amount: number;
  date: string;
  voucherNumber?: string;
  paymentMethod?: string;
  status: string;
}

function assetInventoryExcelColumns(t: (k: string) => string): ExportColumn<ExpenseDoc>[] {
  return [
    { header: t('pages.asset-inventory.colDate'), accessor: r => r.date },
    { header: t('pages.asset-inventory.colDescription'), accessor: r => r.description || '—' },
    { header: t('pages.asset-inventory.colCategory'), accessor: r => r.category },
    { header: 'Voucher', accessor: r => r.voucherNumber || '—' },
    { header: t('pages.asset-inventory.colValue'), accessor: r => r.amount || 0 },
  ];
}

export default function AssetInventoryReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [items, setItems] = useState<ExpenseDoc[]>([]);
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const [trueTotal, setTrueTotal] = useState<number | null>(null);

  useEffect(() => {
    if (!userData?.madrasahId) return;
    getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)))
      .then(setSnap => {
        if (setSnap.docs.length > 0) {
          setSettings(setSnap.docs[0].data() as { nameBangla?: string; name?: string; address?: string; logo?: string });
        }
      });
  }, [userData?.madrasahId]);

  const fetchData = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(
        collection(db, COLLECTIONS.ACCOUNTS_EXPENSE),
        where('madrasahId', '==', userData.madrasahId),
        where('status', '==', 'active'),
        where('category', 'in', ASSET_CATEGORIES),
        limit(SAFETY_CAP)
      ));
      const totalCount = await getAggregateCount(db, COLLECTIONS.ACCOUNTS_EXPENSE, userData.madrasahId, [where('category', 'in', ASSET_CATEGORIES)]);
      setTrueTotal(totalCount);
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }) as ExpenseDoc);
      data.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      setItems(data);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = items.filter(i => {
    const matchSearch = !search || (i.description || '').toLowerCase().includes(search.toLowerCase());
    const matchCategory = !filterCategory || i.category === filterCategory;
    const matchFrom = !fromDate || (i.date || '') >= fromDate;
    const matchTo = !toDate || (i.date || '') <= toDate;
    return matchSearch && matchCategory && matchFrom && matchTo;
  });

  const totalValue = filtered.reduce((s, i) => s + (i.amount || 0), 0);

  const byCategory = ASSET_CATEGORIES.map(cat => ({
    category: cat,
    count: items.filter(i => i.category === cat).length,
    total: items.filter(i => i.category === cat).reduce((s, i) => s + (i.amount || 0), 0),
  }));

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.asset-inventory.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.asset-inventory.subtitle')}</p>
          </div>
          {filtered.length > 0 && (
            <div className="ml-auto">
              <ReportExportBar
                printableElementId="printable-asset-inventory"
                filename="asset-inventory-report"
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={filtered}
                columns={assetInventoryExcelColumns(t)}
              />
            </div>
          )}
        </div>

        {/* Cap Warning */}
        {trueTotal !== null && trueTotal > items.length && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg px-3 py-2 print:hidden">
            <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{t('pages.asset-inventory.capWarning', { shown: items.length, total: trueTotal })}</span>
          </div>
        )}

        {/* Category breakdown */}
        <div className="grid grid-cols-2 gap-3">
          {byCategory.map(c => (
            <div key={c.category}
              onClick={() => setFilterCategory(filterCategory === c.category ? '' : c.category)}
              className={`bg-white rounded-xl border p-4 cursor-pointer transition-all
                ${filterCategory === c.category ? 'border-[#1B4F72] ring-2 ring-[#1B4F72]/20' : 'border-gray-200 hover:border-gray-300'}`}
            >
              <p className="text-xs text-gray-500">{c.category}</p>
              <p className="text-lg font-bold text-gray-900 mt-1">৳{c.total.toLocaleString()}</p>
              <p className="text-xs text-gray-400">{t('pages.asset-inventory.entryCount', { count: c.count })}</p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 print:hidden">
          <div className="relative flex-1 min-w-[180px]">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('pages.asset-inventory.searchPlaceholder')}
              className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
            />
          </div>
          <input type="date" value={fromDate} onChange={e => setFromDate(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
          <input type="date" value={toDate} onChange={e => setToDate(e.target.value)}
            className="px-3 py-2 border border-gray-300 rounded-lg text-sm" />
        </div>

        {/* Table — Lazy Load principle: simple pagination-free list, no images (Blueprint M21) */}
        {fetching ? (
          <div className="space-y-2">
            <SkeletonList count={3} height="h-12" rounded="rounded-lg" />
          </div>
        ) : filtered.length === 0 ? (
          <EmptyState icon={Package} title={t('noRecords')} description={t('pages.asset-inventory.emptyHint')} />
        ) : (
          <div id="printable-asset-inventory" className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.asset-inventory.colDate')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.asset-inventory.colDescription')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.asset-inventory.colCategory')}</th>
                  <th className="px-4 py-3 text-left">Voucher</th>
                  <th className="px-4 py-3 text-right">{t('pages.asset-inventory.colValue')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((i, idx) => (
                  <tr key={i.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-500 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{idx + 1}</td>
                    <td className="px-4 py-3 text-gray-600">{i.date}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{i.description || '—'}</td>
                    <td className="px-4 py-3">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">{i.category}</span>
                    </td>
                    <td className="px-4 py-3 text-gray-500 font-mono text-xs">{i.voucherNumber || '—'}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">৳{(i.amount || 0).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200 text-sm">
                  <td colSpan={5} className="px-4 py-3 sticky left-0 z-10 bg-gray-50">{t('pages.asset-inventory.totalValue')}</td>
                  <td className="px-4 py-3 text-right">৳{totalValue.toLocaleString()}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    </DashboardLayout>
  );
}
