'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, doc, updateDoc, query, where, serverTimestamp,
  orderBy, limit, startAfter, getCountFromServer,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { useToast } from '@/components/ui/Toast';
import { Plus, Heart, Users, UserCheck, UserX, Ban, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// Blueprint M15 — Orphan Sponsor
// একজন Sponsor একাধিক এতিম Sponsor করতে পারবেন — T31 orphan_sponsors-এ mapping (প্রতি sponsor-student জোড়ায় একটি document)
// ছাত্র Fareegeen (স্নাতক/চলে যাওয়া) হলে Admin ম্যানুয়ালি Sponsorship বন্ধ করবেন — auto বন্ধ হয় না

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

type SponsorType = 'individual' | 'institution' | 'foreign';

interface OrphanStudent {
  id: string;
  studentId: string;
  nameBangla: string;
  name: string;
  className: string;
  classId: string;
  status: string;
}

interface SponsorshipMapping {
  id?: string;
  studentId: string;
  studentName: string;
  studentDisplayId: string;
  sponsorName: string;
  sponsorPhone: string;
  sponsorType: SponsorType;
  monthlyAmount: number;
  startDate: string;
  sponsorshipStatus: 'active' | 'stopped';
  stopReason?: string;
  stopDate?: string;
  madrasahId: string;
  status: string;
  createdAt: unknown;
}

export default function OrphanSponsorPage() {
  const t = useTranslations('orphanSponsors');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();
  const { showToast } = useToast();

  const SPONSOR_TYPE_LABELS: Record<SponsorType, string> = {
    individual: t('sponsorTypeIndividual'),
    institution: t('sponsorTypeInstitution'),
    foreign: t('sponsorTypeForeign'),
  };

  const [orphans, setOrphans] = useState<OrphanStudent[]>([]);
  // active mappings — সব orphan-এর সক্রিয় sponsorship, ব্যবসায়িক নিয়মে ছাত্র সংখ্যা দ্বারা বাউন্ডেড (badge/duplicate-check/pledge-sum-এর জন্য)
  const [activeMappings, setActiveMappings] = useState<SponsorshipMapping[]>([]);
  // সব mapping (active + stopped) — বছরের পর বছর জমে, তাই Sponsors ট্যাবে Pagination — Blueprint R04
  const [mappings, setMappings] = useState<SponsorshipMapping[]>([]);
  const [fetching, setFetching] = useState(true);
  const [tab, setTab] = useState<'orphans' | 'sponsors'>('orphans');

  // Pagination — orphan_sponsors (Sponsors tab / full history)
  const [mapCursors, setMapCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [mapPageIndex, setMapPageIndex] = useState(0);
  const [mapHasNext, setMapHasNext] = useState(false);
  const [mapTotalCount, setMapTotalCount] = useState(0);

  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);
  const [stopId, setStopId] = useState<string | null>(null);

  const emptyForm = {
    studentId: '', sponsorName: '', sponsorPhone: '',
    sponsorType: 'individual' as SponsorType, monthlyAmount: '',
    startDate: new Date().toISOString().split('T')[0],
  };
  const [form, setForm] = useState(emptyForm);

  const canManage = hasRole('madrasa_admin', 'principal');

  useEffect(() => {
    if (!loading && !canManage && !hasRole('accountant', 'auditor')) {
      router.push('/dashboard');
    }
  }, [loading, canManage, hasRole, router]);

  const fetchOrphansAndActive = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const [studSnap, activeMapSnap] = await Promise.all([
        getDocs(query(
          collection(db, 'students'),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
          where('isOrphan', '==', true)
        )),
        // active mapping সংখ্যা orphan সংখ্যার সমান বাউন্ডেড (এক orphan-এর সর্বোচ্চ ১টি active sponsorship) — pagination দরকার নেই
        getDocs(query(
          collection(db, 'orphan_sponsors'),
          where('madrasahId', '==', userData.madrasahId),
          where('status', '==', 'active'),
          where('sponsorshipStatus', '==', 'active')
        )),
      ]);
      setOrphans(studSnap.docs.map(d => ({ id: d.id, ...d.data() })) as OrphanStudent[]);
      setActiveMappings(activeMapSnap.docs.map(d => ({ id: d.id, ...d.data() })) as SponsorshipMapping[]);
    } catch (e) { console.error(e); showToast('error', t('loadError')); }
  }, [userData?.madrasahId, showToast, t]);

  // Blueprint R04 — orphan_sponsors (সব status, historical) — Sponsors ট্যাবের জন্য cursor-based pagination
  const fetchMappingsPage = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = mapCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'orphan_sponsors'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('startDate', 'desc'),
      ] as const;
      const mapQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [mapSnap, countSnap] = await Promise.all([
        getDocs(mapQuery),
        getCountFromServer(query(collection(db, 'orphan_sponsors'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);

      setMappings(mapSnap.docs.map(d => ({ id: d.id, ...d.data() })) as SponsorshipMapping[]);
      setMapTotalCount(countSnap.data().count);
      setMapHasNext(mapSnap.docs.length === PAGE_SIZE);
      const lastDoc = mapSnap.docs[mapSnap.docs.length - 1] || null;
      setMapCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setMapPageIndex(targetPageIndex);
    } catch (e) { console.error(e); showToast('error', t('loadError')); }
  }, [userData?.madrasahId, showToast]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchData = useCallback(async () => {
    try {
      await Promise.all([
        fetchOrphansAndActive(),
        fetchMappingsPage(0, [null]),
      ]);
    } finally { setFetching(false); }
  }, [fetchOrphansAndActive, fetchMappingsPage]);

  useEffect(() => { if (userData?.madrasahId) fetchData(); }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToMapNext = () => mapHasNext && fetchMappingsPage(mapPageIndex + 1, mapCursors);
  const goToMapPrev = () => mapPageIndex > 0 && fetchMappingsPage(mapPageIndex - 1, mapCursors);

  const activeMappingFor = (studentId: string) => activeMappings.find(m => m.studentId === studentId && m.sponsorshipStatus === 'active');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    if (!form.studentId || !form.sponsorName.trim() || !form.sponsorPhone.trim()) {
      showToast('error', t('studentSponsorPhoneRequired')); return;
    }
    if (activeMappingFor(form.studentId)) {
      showToast('error', t('alreadySponsored')); return;
    }
    try {
      const student = orphans.find(s => s.id === form.studentId);
      await addDoc(collection(db, 'orphan_sponsors'), {
        studentId: form.studentId,
        studentName: student?.nameBangla || student?.name || '',
        studentDisplayId: student?.studentId || '',
        sponsorName: form.sponsorName,
        sponsorPhone: form.sponsorPhone,
        sponsorType: form.sponsorType,
        monthlyAmount: parseFloat(form.monthlyAmount) || 0,
        startDate: form.startDate,
        sponsorshipStatus: 'active',
        madrasahId: userData.madrasahId,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });
      showToast('success', t('sponsorshipCreated'));
      setShowForm(false);
      setForm(emptyForm);
      fetchData();
    } catch (e) { console.error(e); showToast('error', t('saveFailed')); }
    finally { setSaving(false); }
  };

  // Admin ম্যানুয়ালি Sponsorship বন্ধ করবেন (Fareegeen বা অন্য কারণে) — Blueprint M15
  const handleStop = async (id: string) => {
    try {
      await updateDoc(doc(db, 'orphan_sponsors', id), {
        sponsorshipStatus: 'stopped',
        stopDate: new Date().toISOString().split('T')[0],
        stopReason: t('manuallyStoppedReason'),
        updatedAt: serverTimestamp(),
        updatedBy: userData?.id,
      });
      showToast('success', t('sponsorshipStopped'));
      fetchData();
    } catch { showToast('error', t('stopFailed')); }
    finally { setStopId(null); }
  };

  const unsponsoredOrphans = orphans.filter(o => !activeMappingFor(o.id));
  const sponsoredCount = orphans.length - unsponsoredOrphans.length;
  const totalMonthlyPledge = activeMappings.reduce((s, m) => s + (m.monthlyAmount || 0), 0);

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
            <button
              onClick={() => { setForm(emptyForm); setShowForm(true); }}
              disabled={unsponsoredOrphans.length === 0}
              className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066] disabled:opacity-50"
              title={unsponsoredOrphans.length === 0 ? t('allOrphansSponsoredOrNone') : ''} aria-label={unsponsoredOrphans.length === 0 ? t('allOrphansSponsoredOrNone') : ''}
            >
              <Plus size={16} /> {t('newSponsorship')}
            </button>
          )}
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center"><Heart size={20} className="text-orange-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statTotalOrphans')}</p><p className="text-xl font-bold text-orange-700">{orphans.length}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-green-100 rounded-lg flex items-center justify-center"><UserCheck size={20} className="text-green-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statSponsored')}</p><p className="text-xl font-bold text-green-700">{sponsoredCount}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-red-100 rounded-lg flex items-center justify-center"><UserX size={20} className="text-red-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statUnsponsored')}</p><p className="text-xl font-bold text-red-700">{unsponsoredOrphans.length}</p></div>
            </div>
          </div>
          <div className="bg-white rounded-xl p-4 shadow-sm border border-gray-100">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 bg-blue-100 rounded-lg flex items-center justify-center"><Users size={20} className="text-blue-600" /></div>
              <div><p className="text-xs text-gray-500">{t('statMonthlyPledge')}</p><p className="text-xl font-bold text-blue-700">৳{totalMonthlyPledge.toLocaleString()}</p></div>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="flex gap-2">
          <button onClick={() => setTab('orphans')} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'orphans' ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>{t('tabOrphanList')}</button>
          <button onClick={() => setTab('sponsors')} className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${tab === 'sponsors' ? 'bg-[#1B4F72] text-white' : 'bg-white text-gray-600 border border-gray-200 hover:bg-gray-50'}`}>{t('tabSponsorshipList')}</button>
        </div>

        {tab === 'orphans' ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 overflow-hidden">
            <div className="table-wrapper">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colStudent')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colId')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colClass')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('colSponsorshipStatus')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden lg:table-cell">{t('colSponsor')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {orphans.length === 0 ? (
                    <tr><td colSpan={5}><EmptyState icon={Heart} title={t('noOrphansIdentified')} compact /></td></tr>
                  ) : orphans.map(o => {
                    const m = activeMappingFor(o.id);
                    return (
                      <tr key={o.id} className="hover:bg-gray-50 group">
                        <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{o.nameBangla || o.name}</td>
                        <td className="px-4 py-3 text-gray-500 font-mono text-xs hidden sm:table-cell">{o.studentId}</td>
                        <td className="px-4 py-3 text-gray-600 hidden md:table-cell">{o.className}</td>
                        <td className="px-4 py-3 text-center">
                          {m ? (
                            <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">{t('sponsoredBadge')}</span>
                          ) : (
                            <span className="text-xs bg-gray-100 text-gray-500 px-2 py-0.5 rounded-full">{t('unsponsoredBadge')}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-gray-600 hidden lg:table-cell">{m ? `${m.sponsorName} (${m.sponsorPhone})` : '—'}</td>
                      </tr>
                    );
                  })}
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
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 sticky left-0 z-10 bg-gray-50">{t('colSponsor')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden sm:table-cell">{t('colOrphanStudent')}</th>
                    <th className="text-left px-4 py-3 font-semibold text-gray-700 hidden md:table-cell">{t('colType')}</th>
                    <th className="text-right px-4 py-3 font-semibold text-gray-700">{t('colMonthlyAmount')}</th>
                    <th className="text-center px-4 py-3 font-semibold text-gray-700">{t('colStatus')}</th>
                    <th className="px-4 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {mappings.length === 0 ? (
                    <tr><td colSpan={6}><EmptyState icon={Users} title={t('noSponsorshipsCreated')} compact /></td></tr>
                  ) : mappings.map(m => (
                    <tr key={m.id} className="hover:bg-gray-50 group">
                      <td className="px-4 py-3 font-medium text-gray-900 sticky left-0 z-10 bg-white group-hover:bg-gray-50">{m.sponsorName}<p className="text-xs text-gray-400">{m.sponsorPhone}</p></td>
                      <td className="px-4 py-3 text-gray-600 hidden sm:table-cell">{m.studentName} <span className="text-gray-400 text-xs">({m.studentDisplayId})</span></td>
                      <td className="px-4 py-3 text-gray-600 hidden md:table-cell">{SPONSOR_TYPE_LABELS[m.sponsorType]}</td>
                      <td className="px-4 py-3 text-right font-semibold text-blue-700">৳{(m.monthlyAmount || 0).toLocaleString()}</td>
                      <td className="px-4 py-3 text-center">
                        <span className={`text-xs px-2 py-0.5 rounded-full ${m.sponsorshipStatus === 'active' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                          {m.sponsorshipStatus === 'active' ? t('statusActive') : t('statusStopped')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {m.sponsorshipStatus === 'active' && canManage && (
                          <button onClick={() => setStopId(m.id!)} className="p-3.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" title={t('stopSponsorshipTitle')} aria-label={t('stopSponsorshipTitle')}>
                            <Ban size={15} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Pagination — Blueprint R04 */}
            <div className="flex items-center justify-between px-4 py-3 border-t border-gray-100 text-sm">
              <span className="text-gray-500">{t('pageShowingCount', { page: mapPageIndex + 1, shown: mappings.length, total: mapTotalCount })}</span>
              <div className="flex items-center gap-2">
                <button onClick={goToMapPrev} disabled={mapPageIndex === 0} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                  <ChevronLeft size={14} /> {tc('previous')}
                </button>
                <button onClick={goToMapNext} disabled={!mapHasNext} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                  {tc('next')} <ChevronRight size={14} />
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Add Sponsorship Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md">
            <div className="p-5 border-b border-gray-100"><h2 className="text-lg font-semibold text-gray-900">{t('newSponsorshipModalTitle')}</h2></div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('orphanStudentRequired')}</label>
                <select required value={form.studentId} onChange={e => setForm(p => ({ ...p, studentId: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  <option value="">{t('selectStudent')}</option>
                  {unsponsoredOrphans.map(o => <option key={o.id} value={o.id}>{o.nameBangla || o.name} ({o.studentId})</option>)}
                </select>
                {unsponsoredOrphans.length === 0 && <p className="text-xs text-gray-400 mt-1">{t('allOrphansAlreadySponsored')}</p>}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('sponsorNameRequired')}</label>
                <input required value={form.sponsorName} onChange={e => setForm(p => ({ ...p, sponsorName: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('sponsorPhoneRequired')}</label>
                <input required value={form.sponsorPhone} onChange={e => setForm(p => ({ ...p, sponsorPhone: e.target.value }))} placeholder="01XXXXXXXXX" className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('sponsorTypeLabel')}</label>
                <select value={form.sponsorType} onChange={e => setForm(p => ({ ...p, sponsorType: e.target.value as SponsorType }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]">
                  {Object.entries(SPONSOR_TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('monthlyAmountTaka')}</label>
                  <input type="number" min="0" value={form.monthlyAmount} onChange={e => setForm(p => ({ ...p, monthlyAmount: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('startDateLabel')}</label>
                  <input type="date" value={form.startDate} onChange={e => setForm(p => ({ ...p, startDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]" />
                </div>
              </div>
              <p className="text-xs text-gray-400">{t('multiSponsorNote')}</p>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving || unsponsoredOrphans.length === 0} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? tc('saving') : tc('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        isOpen={!!stopId}
        title={t('stopSponsorshipTitle')}
        message={t('stopConfirmMessage')}
        confirmLabel={tc('yes') + ', ' + t('stopSponsorshipTitle')}
        onConfirm={() => stopId && handleStop(stopId)}
        onCancel={() => setStopId(null)}
      />
    </DashboardLayout>
  );
}
