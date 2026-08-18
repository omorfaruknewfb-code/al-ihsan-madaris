'use client';

import { useTranslations } from 'next-intl';
import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { collection, getDocs, query, where, limit } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import Link from 'next/link';
import { ChevronLeft, Search, Heart, AlertTriangle } from 'lucide-react';
import { COLLECTIONS } from '@/constants/collections';
import { ReportExportBar } from '@/components/reports/ReportExportBar';
import { ExportColumn } from '@/lib/export/tableExport';
import { getAggregateCount } from '@/lib/stats';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// Blueprint R04 — Donor Report-এ কোনো date-bound নেই (donor list বছরের পর বছর
// জমতে থাকবে), তাই নিরাপত্তা cap + accurate total (inactive-students-এর
// মতো একই প্যাটার্ন)।
const SAFETY_CAP = 1000;

interface Donor {
  id: string;
  name: string;
  nameBangla?: string;
  mobile?: string;
  donorType?: 'individual' | 'organization' | 'foreign';
  isMonthly?: boolean;
  totalDonated?: number;
  lastDonationDate?: string;
  status: string;
}

interface DonationEntry {
  donorId: string;
  amount: number;
  donationDate?: string;
  date?: string;
  projectCategory?: string;
  description?: string;
}

function getDonorTypeLabel(t: (k: string) => string, donorType?: string): string {
  const keys: Record<string, string> = {
    individual:   'pages.donor-report.typeIndividual',
    organization: 'pages.donor-report.typeOrganization',
    foreign:      'pages.donor-report.typeForeign',
  };
  const key = donorType && keys[donorType] ? keys[donorType] : keys.individual;
  return t(key);
}

interface DonorExportRow {
  section: string;
  name: string;
  detail: string;
  date: string;
  amount: string;
}

function donorExcelColumns(t: (k: string) => string): ExportColumn<DonorExportRow>[] {
  return [
    { header: t('pages.donor-report.colSection'), accessor: r => r.section },
    { header: t('pages.donor-report.colName'), accessor: r => r.name },
    { header: t('pages.donor-report.colDetail'), accessor: r => r.detail },
    { header: t('pages.donor-report.colDate'), accessor: r => r.date },
    { header: t('pages.donor-report.colAmount'), accessor: r => r.amount },
  ];
}

function buildDonorExportRows(t: (k: string) => string, donors: Donor[], donations: DonationEntry[]): DonorExportRow[] {
  const rows: DonorExportRow[] = donors.map(d => ({
    section: t('pages.donor-report.sectionDonorList'),
    name: d.nameBangla || d.name,
    detail: `${d.mobile || '—'} · ${getDonorTypeLabel(t, d.donorType)}${d.isMonthly ? t('pages.donor-report.monthlyDonorSuffix') : ''}`,
    date: d.lastDonationDate || '—',
    amount: d.totalDonated ? `৳${d.totalDonated.toLocaleString()}` : '—',
  }));
  donations.forEach(don => {
    const donor = donors.find(d => d.id === don.donorId);
    rows.push({
      section: t('pages.donor-report.sectionMonthDonation'),
      name: donor ? (donor.nameBangla || donor.name) : '—',
      detail: don.projectCategory || don.description || '—',
      date: don.donationDate || don.date || '—',
      amount: `৳${don.amount.toLocaleString()}`,
    });
  });
  return rows;
}

export default function DonorReport() {
  const t = useTranslations('reports');
  const { userData } = useAuth();
  const [donors, setDonors] = useState<Donor[]>([]);
  const [donations, setDonations] = useState<DonationEntry[]>([]);
  const [fetching, setFetching] = useState(true);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('');
  const [activeTab, setActiveTab] = useState<'donors' | 'history'>('donors');
  const [selectedMonth, setSelectedMonth] = useState(new Date().getMonth());
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [settings, setSettings] = useState<{ nameBangla?: string; name?: string; address?: string; logo?: string }>({});
  const [trueTotal, setTrueTotal] = useState<number | null>(null);

  const MONTHS = [
    t('pages.donor-report.month1'), t('pages.donor-report.month2'), t('pages.donor-report.month3'), t('pages.donor-report.month4'),
    t('pages.donor-report.month5'), t('pages.donor-report.month6'), t('pages.donor-report.month7'), t('pages.donor-report.month8'),
    t('pages.donor-report.month9'), t('pages.donor-report.month10'), t('pages.donor-report.month11'), t('pages.donor-report.month12'),
  ];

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
      const startDate = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-01`;
      const lastDay   = new Date(selectedYear, selectedMonth + 1, 0).getDate();
      const endDate   = `${selectedYear}-${String(selectedMonth + 1).padStart(2, '0')}-${lastDay}`;

      const donorSnap = await getDocs(query(
        collection(db, COLLECTIONS.DONORS),
        where('madrasahId', '==', userData.madrasahId),
        where('status', '==', 'active'),
        limit(SAFETY_CAP)
      ));
      const totalCount = await getAggregateCount(db, COLLECTIONS.DONORS, userData.madrasahId);
      setTrueTotal(totalCount);

      // Donors list — T30 collection stores both donor profile + donation entries
      const donorList: Donor[] = [];
      const donationList: DonationEntry[] = [];

      donorSnap.docs.forEach(d => {
        const data = d.data() as Donor & { donations?: DonationEntry[] };
        donorList.push({ ...data, id: d.id });
        // If donations are embedded as sub-array
        (data.donations || []).forEach((entry: DonationEntry) => {
          const date = entry.donationDate || entry.date || '';
          if (date >= startDate && date <= endDate) {
            donationList.push({ ...entry, donorId: d.id });
          }
        });
      });

      setDonors(donorList);
      setDonations(donationList);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, selectedMonth, selectedYear]);

  const filteredDonors = donors.filter(d => {
    const matchSearch = !search ||
      (d.nameBangla || d.name || '').toLowerCase().includes(search.toLowerCase()) ||
      (d.mobile || '').includes(search);
    const matchType = !filterType || d.donorType === filterType;
    return matchSearch && matchType;
  });

  const totalDonated  = donors.reduce((s, d) => s + (d.totalDonated || 0), 0);
  const monthlyDonors = donors.filter(d => d.isMonthly).length;
  const monthTotal    = donations.reduce((s, d) => s + (d.amount || 0), 0);

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/madrasa-admin/reports" className="text-gray-500 hover:text-gray-800">
            <ChevronLeft size={22} />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gray-900">{t('pages.donor-report.title')}</h1>
            <p className="text-xs text-gray-500">{t('pages.donor-report.subtitle')}</p>
          </div>
          {donors.length > 0 && (
            <div className="ml-auto print:hidden">
              <ReportExportBar
                printableElementId="printable-donor-report"
                filename={`donor-report-${selectedYear}-${selectedMonth + 1}`}
                madrasaNameBangla={settings.nameBangla || settings.name}
                madrasaAddress={settings.address}
                logoDataUrl={settings.logo}
                printedBy={userData?.name}
                rows={buildDonorExportRows(t, donors, donations)}
                columns={donorExcelColumns(t)}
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
            {t('pages.donor-report.viewReportButton')}
          </button>
        </div>

        {/* Cap Warning */}
        {trueTotal !== null && trueTotal > donors.length && (
          <div className="flex items-start gap-2 bg-amber-50 border border-amber-200 text-amber-800 text-xs rounded-lg px-3 py-2 print:hidden">
            <AlertTriangle size={14} className="flex-shrink-0 mt-0.5" />
            <span>{t('pages.donor-report.capWarning', { shown: donors.length, total: trueTotal })}</span>
          </div>
        )}

        {/* Summary Cards */}
        {donors.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-purple-200 bg-purple-50 p-4 text-center">
              <p className="text-2xl font-bold text-purple-700">{trueTotal ?? donors.length}</p>
              <p className="text-xs text-gray-500">{t('pages.donor-report.totalDonorsLabel')}</p>
            </div>
            <div className="bg-white rounded-xl border border-green-200 p-4 text-center">
              <p className="text-2xl font-bold text-green-700">৳{totalDonated.toLocaleString()}</p>
              <p className="text-xs text-gray-500">{t('pages.donor-report.totalDonatedLabel')}</p>
            </div>
            <div className="bg-white rounded-xl border border-blue-200 p-4 text-center">
              <p className="text-2xl font-bold text-blue-700">{monthlyDonors}</p>
              <p className="text-xs text-gray-500">{t('pages.donor-report.monthlyDonorsLabel')}</p>
            </div>
            <div className="bg-white rounded-xl border border-yellow-200 p-4 text-center">
              <p className="text-2xl font-bold text-yellow-700">৳{monthTotal.toLocaleString()}</p>
              <p className="text-xs text-gray-500">{t('pages.donor-report.monthDonationLabel', { month: MONTHS[selectedMonth] })}</p>
            </div>
          </div>
        )}

        {/* Tabs */}
        <div className="flex border-b border-gray-200 print:hidden">
          {[
            { key: 'donors',  label: t('pages.donor-report.tabDonorList', { count: donors.length }) },
            { key: 'history', label: t('pages.donor-report.tabMonthHistory', { count: donations.length }) },
          ].map(tab => (
            <button key={tab.key} onClick={() => setActiveTab(tab.key as typeof activeTab)}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors
                ${activeTab === tab.key ? 'border-[#1B4F72] text-[#1B4F72]' : 'border-transparent text-gray-500 hover:text-gray-700'}`}>
              {tab.label}
            </button>
          ))}
        </div>

        {/* Donor list filters */}
        {activeTab === 'donors' && (
          <div className="flex flex-wrap gap-3 print:hidden">
            <div className="relative flex-1 min-w-[180px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder={t('pages.donor-report.searchPlaceholder')}
                className="w-full pl-9 pr-3 py-2 border border-gray-300 rounded-lg text-sm" />
            </div>
            <select value={filterType} onChange={e => setFilterType(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-lg text-sm">
              <option value="">{t('pages.donor-report.allTypes')}</option>
              <option value="individual">{t('pages.donor-report.typeIndividual')}</option>
              <option value="organization">{t('pages.donor-report.typeOrganization')}</option>
              <option value="foreign">{t('pages.donor-report.typeForeign')}</option>
            </select>
          </div>
        )}

        <div id="printable-donor-report">
        {fetching ? (
          <SkeletonList count={4} height="h-12" rounded="rounded-lg" gap="space-y-2" />
        ) : donors.length === 0 ? (
          <EmptyState icon={Heart} title={t('pages.donor-report.clickToViewReport')} />
        ) : activeTab === 'donors' ? (
          <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                  <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                  <th className="px-4 py-3 text-left">{t('pages.donor-report.colName')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.donor-report.colMobile')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.donor-report.colType')}</th>
                  <th className="px-4 py-3 text-center">{t('pages.donor-report.colIsMonthly')}</th>
                  <th className="px-4 py-3 text-right">{t('pages.donor-report.colTotalDonation')}</th>
                  <th className="px-4 py-3 text-left">{t('pages.donor-report.colLastDonation')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredDonors.map((d, i) => (
                  <tr key={d.id} className="hover:bg-gray-50 group">
                    <td className="px-4 py-3 text-gray-400 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-gray-900">{d.nameBangla || d.name}</td>
                    <td className="px-4 py-3 text-gray-600">{d.mobile || '—'}</td>
                    <td className="px-4 py-3 text-gray-600">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">
                        {getDonorTypeLabel(t, d.donorType)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      {d.isMonthly
                        ? <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700">{t('pages.donor-report.yesLabel')}</span>
                        : <span className="text-xs text-gray-400">{t('pages.donor-report.noLabel')}</span>}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-green-700">
                      {d.totalDonated ? `৳${d.totalDonated.toLocaleString()}` : '—'}
                    </td>
                    <td className="px-4 py-3 text-gray-500 text-xs">{d.lastDonationDate || '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200 text-sm">
                  <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50" colSpan={5}>{t('pages.donor-report.totalRow')}</td>
                  <td className="px-4 py-3 text-right text-green-700">৳{totalDonated.toLocaleString()}</td>
                  <td className="px-4 py-3" />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          /* Monthly donation history */
          donations.length === 0 ? (
            <EmptyState title={t('pages.donor-report.noDonationThisMonth', { month: MONTHS[selectedMonth], year: selectedYear })} />
          ) : (
            <div className="bg-white rounded-xl border border-gray-200 table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-600 text-xs border-b">
                    <th className="px-4 py-3 text-left sticky left-0 z-10 bg-gray-50">#</th>
                    <th className="px-4 py-3 text-left">{t('pages.donor-report.colDate')}</th>
                    <th className="px-4 py-3 text-left">{t('pages.donor-report.colDonor')}</th>
                    <th className="px-4 py-3 text-left">{t('pages.donor-report.colProjectDetail')}</th>
                    <th className="px-4 py-3 text-right">{t('pages.donor-report.colAmount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {donations.map((don, i) => {
                    const donor = donors.find(d => d.id === don.donorId);
                    return (
                      <tr key={i} className="hover:bg-gray-50 group">
                        <td className="px-4 py-3 text-gray-400 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{i + 1}</td>
                        <td className="px-4 py-3 text-gray-700">{don.donationDate || don.date || '—'}</td>
                        <td className="px-4 py-3 font-medium text-gray-900">
                          {donor ? (donor.nameBangla || donor.name) : '—'}
                        </td>
                        <td className="px-4 py-3 text-gray-600">{don.projectCategory || don.description || '—'}</td>
                        <td className="px-4 py-3 text-right font-medium text-green-700">৳{don.amount.toLocaleString()}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-gray-50 font-semibold border-t-2 border-gray-200">
                    <td className="px-4 py-3 sticky left-0 z-10 bg-gray-50" colSpan={4}>{t('pages.donor-report.totalRow')}</td>
                    <td className="px-4 py-3 text-right text-green-700">৳{monthTotal.toLocaleString()}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        )}
        </div>
      </div>
    </DashboardLayout>
  );
}
