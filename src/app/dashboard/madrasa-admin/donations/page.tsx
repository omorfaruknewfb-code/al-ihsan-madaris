'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, query, where, orderBy, limit, startAfter, serverTimestamp,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { getAggregateSum, getAggregateCount } from '@/lib/stats';
import { Plus, HeartHandshake, Users, Wallet, Repeat, UserPlus, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page
const PAGE_SIZE = 50;

// Blueprint M14 — Donation Fund
// ⚠️ HARD RULE: Donation Income → T30 `donors` collection — কখনো T27 accounts_income-এ যাবে না
// একই collection-এ দুই ধরনের document: recordType='profile' (দাতার প্রোফাইল) ও recordType='donation' (অনুদান এন্ট্রি)

type DonorType = 'individual' | 'institution' | 'foreign';

// canonical stored value বাংলা থাকে (donation document-এ projectCategory field); dropdown ও
// table-এ display-র জন্য নিচের function দিয়ে ভাষা-অনুযায়ী label দেখানো হয়
const PROJECT_CATEGORIES = ['সাধারণ অনুদান', 'মসজিদ নির্মাণ', 'এতিম তহবিল', 'শিক্ষা উপকরণ', 'খাদ্য সহায়তা', 'জরুরি ত্রাণ', 'অন্যান্য'];
const PROJECT_CATEGORY_KEYS: Record<string, string> = {
  'সাধারণ অনুদান': 'general', 'মসজিদ নির্মাণ': 'mosqueConstruction', 'এতিম তহবিল': 'orphanFund',
  'শিক্ষা উপকরণ': 'educationMaterials', 'খাদ্য সহায়তা': 'foodSupport', 'জরুরি ত্রাণ': 'emergencyRelief',
  'অন্যান্য': 'other',
};
function getProjectCategoryLabel(t: (k: string) => string, bnCategory: string): string {
  const key = PROJECT_CATEGORY_KEYS[bnCategory];
  return key ? t(`projectCategories.${key}`) : bnCategory;
}

interface DonorProfile {
  id?: string;
  recordType: 'profile';
  name: string;
  nameBangla: string;
  phone: string;
  donorType: DonorType;
  isMonthlyDonor: boolean;
  address?: string;
  madrasahId: string;
  status: string;
  createdAt: unknown;
}

interface DonationEntry {
  id?: string;
  recordType: 'donation';
  donorId: string;
  donorName: string;
  amount: number;
  projectCategory: string;
  date: string;
  paymentMethod: string;
  receiptNumber: string;
  madrasahId: string;
  status: string;
  createdAt: unknown;
}

export default function DonationFundPage() {
  const t = useTranslations('donations');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const DONOR_TYPE_LABELS: Record<DonorType, string> = {
    individual: t('donorTypeIndividual'),
    institution: t('donorTypeInstitution'),
    foreign: t('donorTypeForeign'),
  };

  const [donors, setDonors] = useState<DonorProfile[]>([]);       // বর্তমান page-এর donor list (tab='donors' হলে paginated)
  const [allDonorsForDropdown, setAllDonorsForDropdown] = useState<DonorProfile[]>([]); // অনুদান ফর্মের dropdown-এর জন্য সম্পূর্ণ তালিকা
  const [donations, setDonations] = useState<DonationEntry[]>([]);
  const [donorTotals, setDonorTotals] = useState<Record<string, number>>({});
  const [fetching, setFetching] = useState(true);
  const [tab, setTab] = useState<'donations' | 'donors'>('donations');

  const [showDonorForm, setShowDonorForm] = useState(false);
  const [showDonationForm, setShowDonationForm] = useState(false);
  const [saving, setSaving] = useState(true);

  const emptyDonorForm = { name: '', nameBangla: '', phone: '', donorType: 'individual' as DonorType, isMonthlyDonor: false, address: '' };
  const [donorForm, setDonorForm] = useState(emptyDonorForm);

  const emptyDonationForm = { donorId: '', amount: '', projectCategory: '', date: new Date().toISOString().split('T')[0], paymentMethod: 'cash' };
  const [donationForm, setDonationForm] = useState(emptyDonationForm);

  const canManage = hasRole('madrasa_admin', 'principal', 'accountant');

  // Pagination — Blueprint R04 (tab অনুযায়ী আলাদা cursor)
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);

  // Server-side Aggregation — সম্পূর্ণ Collection-এর উপর সঠিক টোটাল, pagination-নিরপেক্ষ (R04)
  const [aggTotals, setAggTotals] = useState({ totalDonation: 0, donorCount: 0, monthlyDonorsCount: 0 });

  useEffect(() => {
    if (!loading && !canManage && !hasRole('auditor')) {
      router.push('/dashboard');
    }
  }, [loading, canManage, hasRole, router]);

  const fetchAggregates = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const [total, donorCount, monthlyCount] = await Promise.all([
        getAggregateSum(db, 'donors', mid, 'amount', [where('recordType', '==', 'donation')]),
        getAggregateCount(db, 'donors', mid, [where('recordType', '==', 'profile')]),
        getAggregateCount(db, 'donors', mid, [where('recordType', '==', 'profile'), where('isMonthlyDonor', '==', true)]),
      ]);
      setAggTotals({ totalDonation: total.total, donorCount, monthlyDonorsCount: monthlyCount });
    } finally { setFetching(false); }
  }, [userData?.madrasahId]);

  // অনুদান ফর্মের Donor Dropdown-এর জন্য সম্পূর্ণ profile তালিকা (এটি pagination থেকে স্বাধীন —
  // একটি নির্দিষ্ট দাতা বেছে নেওয়ার জন্য পুরো তালিকা দরকার)
  const fetchAllDonorsForDropdown = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const snap = await getDocs(query(collection(db, 'donors'), where('madrasahId', '==', userData.madrasahId), where('status', '==', 'active'), where('recordType', '==', 'profile')));
      setAllDonorsForDropdown(snap.docs.map(d => ({ id: d.id, ...d.data() })) as DonorProfile[]);
    } finally { setFetching(false); }
  }, [userData?.madrasahId]);

  const fetchData = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors, activeTab: 'donations' | 'donors' = tab) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;

      if (activeTab === 'donations') {
        const baseQuery = [
          collection(db, 'donors'),
          where('madrasahId', '==', mid),
          where('status', '==', 'active'),
          where('recordType', '==', 'donation'),
          orderBy('date', 'desc'),
        ] as const;
        const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
        const snap = await getDocs(q);
        setDonations(snap.docs.map(d => ({ id: d.id, ...d.data() })) as DonationEntry[]);
        setHasNextPage(snap.docs.length === PAGE_SIZE);
        const lastDoc = snap.docs[snap.docs.length - 1] || null;
        setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
        setPageIndex(targetPageIndex);
      } else {
        const baseQuery = [
          collection(db, 'donors'),
          where('madrasahId', '==', mid),
          where('status', '==', 'active'),
          where('recordType', '==', 'profile'),
          orderBy('nameBangla', 'asc'),
        ] as const;
        const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
        const snap = await getDocs(q);
        const pageDonors = snap.docs.map(d => ({ id: d.id, ...d.data() })) as DonorProfile[];
        setDonors(pageDonors);
        setHasNextPage(snap.docs.length === PAGE_SIZE);
        const lastDoc = snap.docs[snap.docs.length - 1] || null;
        setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
        setPageIndex(targetPageIndex);

        // এই page-এর প্রতিটি দাতার মোট অনুদান — Aggregation Query (donor প্রতি একটি sum query)
        const totalsEntries = await Promise.all(
          pageDonors.map(async (d) => [d.id as string, (await getAggregateSum(db, 'donors', mid, 'amount', [where('recordType', '==', 'donation'), where('donorId', '==', d.id)])).total] as const)
        );
        setDonorTotals(Object.fromEntries(totalsEntries));
      }
    } finally { setFetching(false); }
  }, [userData?.madrasahId, showToast, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (userData?.madrasahId) {
      fetchData(0, [null], tab).catch(e => { console.error(e); showToast('error', t('loadError')); });
      fetchAggregates().catch(e => console.error('Aggregate fetch failed', e));
      fetchAllDonorsForDropdown().catch(e => console.error(e));
    }
  }, [userData?.madrasahId, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => { if (hasNextPage) fetchData(pageIndex + 1, pageCursors, tab).catch(e => console.error(e)); };
  const goToPrevPage = () => { if (pageIndex > 0) fetchData(pageIndex - 1, pageCursors, tab).catch(e => console.error(e)); };
  const changeTab = (t: 'donations' | 'donors') => { setTab(t); setPageCursors([null]); setPageIndex(0); };

  const handleAddDonor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    if (!donorForm.nameBangla.trim() || !donorForm.phone.trim()) { showToast('error', t('nameMobileRequired')); return; }
    try {
      await addDoc(collection(db, 'donors'), {
        ...donorForm,
        recordType: 'profile',
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });
      showToast('success', t('donorProfileCreated'));
      setShowDonorForm(false);
      setDonorForm(emptyDonorForm);
      fetchData(0, [null], tab).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
      fetchAllDonorsForDropdown().catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  const handleAddDonation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    if (!donationForm.donorId || !donationForm.projectCategory) { showToast('error', t('donorProjectRequired')); return; }
    try {
      const donor = allDonorsForDropdown.find(d => d.id === donationForm.donorId);
      const receiptNumber = `DON-${Date.now().toString().slice(-8)}`;
      await addDoc(collection(db, 'donors'), {
        recordType: 'donation', // ⚠️ T30-এ — T27 accounts_income-এ নয় (Blueprint M14 HARD RULE)
        donorId: donationForm.donorId,
        donorName: donor?.nameBangla || donor?.name || '',
        amount: parseFloat(donationForm.amount) || 0,
        projectCategory: donationForm.projectCategory,
        date: donationForm.date,
        paymentMethod: donationForm.paymentMethod,
        receiptNumber,
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });
      showToast('success', t('donationSaved', { receipt: receiptNumber }));
      setShowDonationForm(false);
      setDonationForm(emptyDonationForm);
      fetchData(0, [null], tab).catch(e => console.error(e));
      fetchAggregates().catch(e => console.error(e));
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  const { totalDonation, donorCount, monthlyDonorsCount } = aggTotals;
  const donorTotal = (donorId: string) => donorTotals[donorId] || 0;

  if (loading || fetching) return (
    <DashboardLayout>
      <div className="space-y-4">{[...Array(5)].map((_, i) => <div key={i} className="h-14 skeleton rounded-xl" />)}</div>
    </DashboardLayout>
  );

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          {canManage && (
            <div className="flex gap-2">
              <button onClick={() => { setDonorForm(emptyDonorForm); setShowDonorForm(true); }} className="flex items-center gap-2 bg-white border border-gray-300 text-gray-700 px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-50">
                <UserPlus size={16} /> {t('newDonor')}
              </button>
              <button
                onClick={() => { setDonationForm(emptyDonationForm); setShowDonationForm(true); }}
                disabled={allDonorsForDropdown.length === 0}
                className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50"
                title={allDonorsForDropdown.length === 0 ? t('addDonorFirst') : ''} aria-label={allDonorsForDropdown.length === 0 ? t('addDonorFirst') : ''}
              >
                <Plus size={16} /> {t('donationEntry')}
              </button>
            </div>
          )}
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-purple-100 rounded-lg flex items-center justify-center"><Wallet size={20} className="text-purple-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statTotalDonation')}</p><p className="text-xl font-bold text-purple-700">৳{totalDonation.toLocaleString()}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center"><Users size={20} className="text-blue-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statTotalDonors')}</p><p className="text-xl font-bold text-blue-700">{donorCount} {t('personsSuffix')}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><Repeat size={20} className="text-green-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statMonthlyDonors')}</p><p className="text-xl font-bold text-green-700">{monthlyDonorsCount} {t('personsSuffix')}</p></div>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-2">
          <button onClick={() => changeTab('donations')} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'donations' ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>{t('tabDonationList')}</button>
          <button onClick={() => changeTab('donors')} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'donors' ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>{t('tabDonorList')}</button>
        </div>

        {tab === 'donations' ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colDate')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700">{t('colDonor')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colProject')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colReceipt')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('colAmount')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {donations.length === 0 ? (
                    <tr><td colSpan={5}><EmptyState icon={HeartHandshake} title={t('noDonationRecords')} compact /></td></tr>
                  ) : donations.map(d => (
                    <tr key={d.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 text-gray-600 text-xs sticky left-0 z-10 bg-white group-hover:bg-gray-50">{d.date}</td>
                      <td className="px-4 py-3 font-medium text-gray-900">{d.donorName}</td>
                      <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{getProjectCategoryLabel(t, d.projectCategory)}</td>
                      <td className="px-4 py-3 text-gray-400 text-xs hidden md:table-cell">{d.receiptNumber}</td>
                      <td className="px-4 py-3 text-right font-semibold text-purple-700">৳{(d.amount || 0).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colName')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colMobile')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colType')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('colMonthlyDonor')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('colTotalDonation')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {donors.length === 0 ? (
                    <tr><td colSpan={5}><EmptyState icon={Users} title={t('noDonors')} compact /></td></tr>
                  ) : donors.map(d => (
                    <tr key={d.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{d.nameBangla || d.name}</td>
                      <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{d.phone}</td>
                      <td className="px-4 py-3 text-center text-gray-600 hidden md:table-cell">{DONOR_TYPE_LABELS[d.donorType]}</td>
                      <td className="px-4 py-3 text-center">
                        {d.isMonthlyDonor && <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">{t('monthlyBadge')}</span>}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-purple-700">৳{donorTotal(d.id!).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Pagination — Blueprint R04 */}
        <div className="flex items-center justify-between px-1 text-sm">
          <span className="text-gray-500">
            {t('pageInfo', { page: pageIndex + 1, count: (tab === 'donations' ? donations.length : donors.length), total: tab === 'donations' ? '—' : donorCount })}
          </span>
          <div className="flex items-center gap-2">
            <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 bg-white">
              <ChevronLeft size={14} /> {tc('previous')}
            </button>
            <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 bg-white">
              {tc('next')} <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {/* Add Donor Modal */}
      {showDonorForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowDonorForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100"><h2 className="text-lg font-semibold text-gray-900">{t('newDonorProfile')}</h2></div>
            <form onSubmit={handleAddDonor} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameBanglaRequired')}</label>
                <input required value={donorForm.nameBangla} onChange={e => setDonorForm(p => ({ ...p, nameBangla: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('nameEnglish')}</label>
                <input value={donorForm.name} onChange={e => setDonorForm(p => ({ ...p, name: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('mobileRequired')}</label>
                <input required value={donorForm.phone} onChange={e => setDonorForm(p => ({ ...p, phone: e.target.value }))} placeholder="01XXXXXXXXX" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('donorTypeLabel')}</label>
                <select value={donorForm.donorType} onChange={e => setDonorForm(p => ({ ...p, donorType: e.target.value as DonorType }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  {Object.entries(DONOR_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('addressLabel')}</label>
                <input value={donorForm.address} onChange={e => setDonorForm(p => ({ ...p, address: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={donorForm.isMonthlyDonor} onChange={e => setDonorForm(p => ({ ...p, isMonthlyDonor: e.target.checked }))} className="w-4 h-4 rounded" />
                <span className="text-sm text-gray-700">{t('monthlyDonorCheckbox')}</span>
              </label>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowDonorForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Donation Modal */}
      {showDonationForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowDonationForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100"><h2 className="text-lg font-semibold text-gray-900">{t('newDonationEntry')}</h2></div>
            <form onSubmit={handleAddDonation} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('donorRequired')}</label>
                <select required value={donationForm.donorId} onChange={e => setDonationForm(p => ({ ...p, donorId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectDonor')}</option>
                  {allDonorsForDropdown.map(d => <option key={d.id} value={d.id}>{d.nameBangla || d.name} ({d.phone})</option>)}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('projectCategoryRequired')}</label>
                <select required value={donationForm.projectCategory} onChange={e => setDonationForm(p => ({ ...p, projectCategory: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectOption')}</option>
                  {PROJECT_CATEGORIES.map(c => <option key={c} value={c}>{getProjectCategoryLabel(t, c)}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('amountTakaRequired')}</label>
                  <input type="number" required min="0" value={donationForm.amount} onChange={e => setDonationForm(p => ({ ...p, amount: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('dateLabel')}</label>
                  <input type="date" value={donationForm.date} onChange={e => setDonationForm(p => ({ ...p, date: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('paymentMethodLabel')}</label>
                <select value={donationForm.paymentMethod} onChange={e => setDonationForm(p => ({ ...p, paymentMethod: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="cash">{t('paymentCash')}</option>
                  <option value="bkash">{t('paymentBkash')}</option>
                  <option value="nagad">{t('paymentNagad')}</option>
                  <option value="bank">{t('paymentBank')}</option>
                </select>
              </div>
              <p className="text-xs text-gray-400">{t('receiptAutoNote')}</p>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowDonationForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
