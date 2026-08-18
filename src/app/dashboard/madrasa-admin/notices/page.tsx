'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import {
  collection, getDocs, addDoc, query, where, orderBy, limit, startAfter, serverTimestamp, doc, updateDoc,
  getCountFromServer, type QueryDocumentSnapshot, type DocumentData
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { Plus, Bell, Pin, Trash2, ExternalLink, ChevronLeft, ChevronRight } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
const PAGE_SIZE = 50;

interface Notice {
  id?: string;
  title: string;
  content: string;
  noticeType: 'general' | 'urgent' | 'exam' | 'holiday';
  targetAudience: 'all' | 'students' | 'teachers' | 'parents';
  isPinned: boolean;
  whatsappShare: boolean;
  madrasahId: string;
  status: string;
  createdAt: unknown;
  createdBy: string;
  publishedDate: string;
}

const TYPE_COLORS: Record<string, string> = {
  general: 'bg-blue-100 text-blue-700',
  urgent: 'bg-red-100 text-red-700',
  exam: 'bg-purple-100 text-purple-700',
  holiday: 'bg-green-100 text-green-700',
};

export default function NoticesPage() {
  const { userData, hasRole } = useAuth();
  // Firestore rules-এ create/update শুধু madrasa_admin/principal-কে অনুমতি দেয়।
  // এই পেজ-ই একমাত্র notices view (parent/teacher/student-এর জন্য আলাদা read-only পেজ নেই),
  // তাই redirect না করে শুধু write action (New/Pin/Delete) hide করা হয়েছে।
  const canManage = hasRole('madrasa_admin', 'principal');
  const { showToast } = useToast();
  const t = useTranslations('notices');
  const tc = useTranslations('common');
  const TYPE_LABELS: Record<string, string> = { general: t('type.general'), urgent: t('type.urgent'), exam: t('type.exam'), holiday: t('type.holiday') };
  const AUDIENCE_LABELS: Record<string, string> = { all: t('audience.all'), students: t('audience.students'), teachers: t('audience.teachers'), parents: t('audience.parents') };
  const [notices, setNotices] = useState<Notice[]>([]);
  const [fetching, setFetching] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(true);

  // Pagination — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalCount, setTotalCount] = useState(0);

  const [formData, setFormData] = useState({
    title: '', content: '',
    noticeType: 'general' as 'general' | 'urgent' | 'exam' | 'holiday',
    targetAudience: 'all' as 'all' | 'students' | 'teachers' | 'parents',
    isPinned: false, whatsappShare: false,
    publishedDate: new Date().toISOString().split('T')[0],
  });

  const fetchNotices = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, 'notices'),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('isPinned', 'desc'),
        orderBy('publishedDate', 'desc'),
      ] as const;
      const noticeQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [snap, countSnap] = await Promise.all([
        getDocs(noticeQuery),
        getCountFromServer(query(collection(db, 'notices'), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);
      setNotices(snap.docs.map(d => ({ id: d.id, ...d.data() })) as Notice[]);
      setTotalCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);

      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => {
        const next = [...prev];
        next[targetPageIndex + 1] = lastDoc;
        return next;
      });
      setPageIndex(targetPageIndex);
    } finally { setFetching(false); }
  }, [userData?.madrasahId, pageCursors]);

  useEffect(() => {
    if (userData?.madrasahId) fetchNotices(0, [null]).catch(() => showToast('error', t('errorLoadFailed')));
  }, [userData?.madrasahId]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchNotices(pageIndex + 1).catch(() => showToast('error', t('errorLoadFailed')));
  const goToPrevPage = () => pageIndex > 0 && fetchNotices(pageIndex - 1).catch(() => showToast('error', t('errorLoadFailed')));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userData?.madrasahId) return;
    try {
      await addDoc(collection(db, 'notices'), {
        ...formData, madrasahId: userData.madrasahId, status: 'active',
        createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
        createdBy: userData.id, updatedBy: userData.id,
      });
      showToast('success', t('successPublished'));
      setShowForm(false);
      setFormData(prev => ({ ...prev, title: '', content: '' }));
      fetchNotices();
    } catch { showToast('error', t('errorPublishFailed')); }
    finally { setSaving(false); }
  };

  const handleDelete = async (id: string) => {
    try {
      await updateDoc(doc(db, 'notices', id), { status: 'deleted', updatedAt: serverTimestamp() });
      showToast('success', t('successDeleted'));
      fetchNotices();
    } catch { showToast('error', t('errorDeleteFailed')); }
  };

  const handlePin = async (notice: Notice) => {
    try {
      await updateDoc(doc(db, 'notices', notice.id!), { isPinned: !notice.isPinned, updatedAt: serverTimestamp() });
      fetchNotices();
    } catch { showToast('error', t('errorUpdateFailed')); }
  };

  const getWhatsAppUrl = (notice: Notice) => {
    const text = encodeURIComponent(`📢 ${notice.title}\n\n${notice.content}\n\n— ${t('footerBrand')}`);
    return `https://wa.me/?text=${text}`;
  };

  if (fetching) return <DashboardLayout><div className="space-y-4">{[...Array(4)].map((_, i) => <div key={i} className="h-24 skeleton rounded-xl" />)}</div></DashboardLayout>;

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div><h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1><p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p></div>
          {canManage && (
            <button onClick={() => setShowForm(true)} className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]">
              <Plus size={16} /> {t('newNoticeButton')}
            </button>
          )}
        </div>

        {notices.length === 0 ? (
          <EmptyState icon={Bell} title={t('noNotices')} />
        ) : (
          <div className="space-y-3">
            {notices.map(notice => (
              <div key={notice.id} className={`bg-white rounded-xl shadow-sm border p-5 ${notice.isPinned ? 'border-yellow-300 bg-yellow-50/30' : 'border-gray-100'}`}>
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      {notice.isPinned && <Pin size={14} className="text-yellow-500" />}
                      <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${TYPE_COLORS[notice.noticeType]}`}>{TYPE_LABELS[notice.noticeType]}</span>
                      <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-gray-100 text-gray-600">{AUDIENCE_LABELS[notice.targetAudience]}</span>
                      <span className="text-xs text-gray-400">{notice.publishedDate}</span>
                    </div>
                    <h3 className="font-semibold text-gray-900 mb-1">{notice.title}</h3>
                    <p className="text-sm text-gray-600 line-clamp-2">{notice.content}</p>
                  </div>
                  <div className="flex items-center gap-1 flex-shrink-0">
                    {notice.whatsappShare && (
                      <a href={getWhatsAppUrl(notice)} target="_blank" rel="noopener noreferrer"
                        className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-green-600 hover:bg-green-50 rounded-lg transition-colors" title={t('shareWhatsAppTitle')} aria-label={t('shareWhatsAppTitle')}>
                        <ExternalLink size={16} />
                      </a>
                    )}
                    {canManage && (
                      <>
                        <button onClick={() => handlePin(notice)} className={`p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center rounded-lg transition-colors ${notice.isPinned ? 'text-yellow-600 bg-yellow-50' : 'text-gray-400 hover:bg-gray-50'}`} title={notice.isPinned ? t('unpinNotice') : t('pinNotice')} aria-label={notice.isPinned ? t('unpinNotice') : t('pinNotice')}>
                          <Pin size={16} />
                        </button>
                        <button onClick={() => handleDelete(notice.id!)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-red-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors" aria-label={tc('delete')}>
                          <Trash2 size={16} />
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Pagination — Blueprint R04 */}
        <div className="flex items-center justify-between mt-4 text-sm">
          <span className="text-gray-500">{t('pageShowingCount', { page: pageIndex + 1, shown: notices.length, total: totalCount })}</span>
          <div className="flex gap-2">
            <button onClick={goToPrevPage} disabled={pageIndex === 0 || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
              <ChevronLeft size={14} /> {tc('previous')}
            </button>
            <button onClick={goToNextPage} disabled={!hasNextPage || fetching} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
              {tc('next')} <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setShowForm(false)} />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
            <div className="p-5 border-b border-gray-100"><h2 className="text-lg font-semibold">{t('newNoticeModalTitle')}</h2></div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('noticeTitle')} *</label>
                <input required value={formData.title} onChange={e => setFormData(p => ({ ...p, title: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" placeholder={t('titlePlaceholder')} />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('noticeBody')} *</label>
                <textarea required rows={5} value={formData.content} onChange={e => setFormData(p => ({ ...p, content: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20 resize-none" placeholder={t('contentPlaceholder')} />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('typeFieldLabel')}</label>
                  <select value={formData.noticeType} onChange={e => setFormData(p => ({ ...p, noticeType: e.target.value as 'general' }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20">
                    {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('audienceFieldLabel')}</label>
                  <select value={formData.targetAudience} onChange={e => setFormData(p => ({ ...p, targetAudience: e.target.value as 'all' }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20">
                    {Object.entries(AUDIENCE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">{t('publishDate')}</label>
                <input type="date" value={formData.publishedDate} onChange={e => setFormData(p => ({ ...p, publishedDate: e.target.value }))} className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/20" />
              </div>
              <div className="flex gap-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={formData.isPinned} onChange={e => setFormData(p => ({ ...p, isPinned: e.target.checked }))} className="w-4 h-4 rounded" />
                  <span className="text-sm text-gray-700">{t('pinNotice')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={formData.whatsappShare} onChange={e => setFormData(p => ({ ...p, whatsappShare: e.target.checked }))} className="w-4 h-4 rounded" />
                  <span className="text-sm text-gray-700">{t('showWhatsappCheckbox')}</span>
                </label>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowForm(false)} className="flex-1 py-2 border border-gray-300 rounded-lg text-sm">{tc('cancel')}</button>
                <button type="submit" disabled={saving} className="flex-1 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium disabled:opacity-50">
                  {saving ? t('publishingInProgress') : t('publishButton')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
