'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import {
  collection, getDocs, addDoc, updateDoc, doc, query, where,
  serverTimestamp, onSnapshot,
  orderBy, limit, startAfter, getCountFromServer,
  type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { uploadToCloudinary } from '@/lib/cloudinary';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  Globe, FileText, Plus, Edit2, Eye, Lock, Image as ImageIcon,
  Save, X, Settings as SettingsIcon, ExternalLink, Upload, Loader2,
  ChevronLeft, ChevronRight,
} from 'lucide-react';

// Blueprint R04 — Server-side Pagination, সর্বোচ্চ ৫০টি Record per page, cursor-based
// নোট: cms_pages collection স্বভাবতই ছোট থাকে (৬টি Default + অল্প Custom page) — তবুও consistency-র জন্য একই প্যাটার্ন
const PAGE_SIZE = 50;

// ─── M23 Website CMS — Blueprint v1.0 §M23 / T46 cms_pages ───
// Paid Add-on — gated server-side by Firestore Rules (madrasaHasWebsiteCMS)
// and here on the frontend by reading T03 madrasas.websiteCMS

interface CmsPage {
  id?: string;
  madrasahId: string;
  pageType: 'home' | 'about' | 'admission_notice' | 'news_events' | 'gallery' | 'contact' | 'custom';
  slug: string;
  titleBn: string;
  titleEn: string;
  content: string; // simple rich text / HTML body
  imageUrl?: string;
  status: string;
  createdAt: unknown;
  updatedAt: unknown;
  createdBy: string;
  updatedBy: string;
}

type Tab = 'pages' | 'settings';

export default function WebsiteCmsPage() {
  const t = useTranslations('websiteCms');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const { showToast } = useToast();
  const router = useRouter();

  // Role-gate audit ফিক্স — Blueprint M23: "Admin নিজে সব Content Edit করবেন" —
  // এই পেজে আগে কোনো role check-ই ছিল না, ফলে যেকোনো logged-in user (Teacher,
  // Parent, ইত্যাদি) সরাসরি URL দিয়ে পুরো Website CMS panel access করতে পারতেন।
  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin') && !hasRole('principal')) {
      router.push('/dashboard');
    }
  }, [loading, hasRole, router]);

  const DEFAULT_PAGE_TYPES: { type: CmsPage['pageType']; labelBn: string; slug: string }[] = [
    { type: 'home', labelBn: t('pageHome'), slug: 'home' },
    { type: 'about', labelBn: t('pageAbout'), slug: 'about' },
    { type: 'admission_notice', labelBn: t('pageAdmissionNotice'), slug: 'admission' },
    { type: 'news_events', labelBn: t('pageNewsEvents'), slug: 'news-events' },
    { type: 'gallery', labelBn: t('pageGallery'), slug: 'gallery' },
    { type: 'contact', labelBn: t('pageContact'), slug: 'contact' },
  ];

  const [checkingAccess, setCheckingAccess] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);
  const [tab, setTab] = useState<Tab>('pages');

  const [pages, setPages] = useState<CmsPage[]>([]);
  const [fetching, setFetching] = useState(true);
  const [editing, setEditing] = useState<CmsPage | null>(null);
  const [saving, setSaving] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Pagination — cms_pages — Blueprint R04
  const [pageCursors, setPageCursors] = useState<Array<QueryDocumentSnapshot<DocumentData> | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);
  const [totalPageCount, setTotalPageCount] = useState(0);

  // Custom domain / subdomain settings (M23 §domain)
  const [customDomain, setCustomDomain] = useState('');
  const [savingDomain, setSavingDomain] = useState(true);

  // ── Server-side gate verification (mirrors firestore.rules madrasaHasWebsiteCMS) ──
  useEffect(() => {
    if (!userData?.madrasahId) return;
    const unsub = onSnapshot(doc(db, COLLECTIONS.MADRASAS, userData.madrasahId), (snap) => {
      const data = snap.data();
      setHasAccess(data?.websiteCMS === true);
      setCustomDomain((data?.customDomain as string) || '');
      setCheckingAccess(false);
    }, () => setCheckingAccess(false));
    return () => unsub();
  }, [userData?.madrasahId]);

  const fetchPages = useCallback(async (targetPageIndex: number = 0, cursors: Array<QueryDocumentSnapshot<DocumentData> | null> = pageCursors) => {
    if (!userData?.madrasahId || !hasAccess) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const baseQuery = [
        collection(db, COLLECTIONS.CMS_PAGES),
        where('madrasahId', '==', mid),
        where('status', '==', 'active'),
        orderBy('createdAt', 'desc'),
      ] as const;
      const pagesQuery = cursor
        ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE))
        : query(...baseQuery, limit(PAGE_SIZE));

      const [snap, countSnap] = await Promise.all([
        getDocs(pagesQuery),
        getCountFromServer(query(collection(db, COLLECTIONS.CMS_PAGES), where('madrasahId', '==', mid), where('status', '==', 'active'))),
      ]);

      setPages(snap.docs.map(d => ({ ...(d.data() as CmsPage), id: d.id })));
      setTotalPageCount(countSnap.data().count);
      setHasNextPage(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setPageIndex(targetPageIndex);
    } finally {
      setFetching(false);
    }
  }, [userData?.madrasahId, hasAccess, pageCursors]);

  useEffect(() => {
    fetchPages(0, [null]).catch(e => { console.error(e); showToast('error', t('loadPagesFailed')); });
  }, [userData?.madrasahId, hasAccess]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchPages(pageIndex + 1, pageCursors).catch(e => { console.error(e); showToast('error', t('loadPagesFailed')); });
  const goToPrevPage = () => pageIndex > 0 && fetchPages(pageIndex - 1, pageCursors).catch(e => { console.error(e); showToast('error', t('loadPagesFailed')); });

  const openEditor = (defaults: { type: CmsPage['pageType']; labelBn: string; slug: string } | CmsPage) => {
    const existing = pages.find(p => p.slug === (('slug' in defaults) ? defaults.slug : ''));
    if (existing) { setEditing(existing); return; }
    if ('pageType' in defaults && 'id' in defaults) {
      setEditing(defaults as CmsPage);
      return;
    }
    const d = defaults as { type: CmsPage['pageType']; labelBn: string; slug: string };
    setEditing({
      madrasahId: userData?.madrasahId || '',
      pageType: d.type,
      slug: d.slug,
      titleBn: d.labelBn,
      titleEn: '',
      content: '',
      imageUrl: '',
      status: 'active',
      createdAt: null, updatedAt: null,
      createdBy: userData?.id || '', updatedBy: userData?.id || '',
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !editing || !userData?.madrasahId) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      showToast('error', t('imageTypeError'));
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      showToast('error', t('imageSizeError'));
      return;
    }
    setUploadingImage(true);
    setUploadProgress(0);
    try {
      // শূন্য-খরচ Migration — Firebase Storage বদলে Cloudinary (দেখুন src/lib/cloudinary.ts)
      const storagePath = `al-ihsan/madrasas/${userData.madrasahId}/cms_pages/${editing.slug}`;
      const imageUrl = await uploadToCloudinary(
        file,
        storagePath,
        (pct) => setUploadProgress(pct)
      );
      setEditing(prev => prev ? { ...prev, imageUrl } : prev);
      showToast('success', t('imageUploaded'));
    } catch (e) {
      console.error(e);
      showToast('error', t('imageUploadFailed'));
    } finally {
      setUploadingImage(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSave = async () => {
    if (!editing || !userData?.madrasahId) return;
    if (!editing.titleBn.trim()) { showToast('error', t('titleRequiredToast')); return; }
    try {
      if (editing.id) {
        await updateDoc(doc(db, COLLECTIONS.CMS_PAGES, editing.id), {
          titleBn: editing.titleBn,
          titleEn: editing.titleEn,
          content: editing.content,
          imageUrl: editing.imageUrl || '',
          updatedAt: serverTimestamp(),
          updatedBy: userData.id,
        });
        showToast('success', t('pageUpdated'));
      } else {
        await addDoc(collection(db, COLLECTIONS.CMS_PAGES), {
          ...editing,
          madrasahId: userData.madrasahId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData.id,
          updatedBy: userData.id,
        });
        showToast('success', t('pageCreated'));
      }
      setEditing(null);
      fetchPages(0, [null]);
    } catch (e) {
      console.error(e);
      showToast('error', t('saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDomain = async () => {
    if (!userData?.madrasahId) return;
    try {
      await updateDoc(doc(db, COLLECTIONS.MADRASAS, userData.madrasahId), {
        customDomain: customDomain.trim(),
        updatedAt: serverTimestamp(),
      });
      showToast('success', t('domainSaved'));
    } catch (e) {
      console.error(e);
      showToast('error', t('domainSaveFailed'));
    } finally {
      setSavingDomain(false);
    }
  };

  // ── Loading state ──
  if (checkingAccess) {
    return (
      <DashboardLayout>
        <div className="space-y-3">
          <Skeleton height="h-8" width="w-1/3" />
          <Skeleton height="h-40" />
        </div>
      </DashboardLayout>
    );
  }

  // ── Gate: websiteCMS add-on not enabled (M23 — Paid Add-on, server-verified) ──
  if (!hasAccess) {
    return (
      <DashboardLayout>
        <div className="max-w-xl mx-auto mt-10 bg-white rounded-2xl shadow-sm border border-gray-100 p-8 text-center">
          <div className="w-16 h-16 mx-auto bg-blue-50 rounded-full flex items-center justify-center mb-4">
            <Lock size={28} className="text-[#1B4F72]" />
          </div>
          <h2 className="text-lg font-bold text-gray-900 mb-2">{t('addonTitle')}</h2>
          <p className="text-sm text-gray-600 mb-6">
            {t('addonMessage')}
          </p>
          <a
            href={`https://wa.me/8801752564338?text=${encodeURIComponent(t('whatsappActivateMsg'))}`}
            target="_blank" rel="noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#1B4F72] text-white rounded-xl text-sm font-semibold hover:bg-[#154066]"
          >
            {t('contactUs')}
          </a>
        </div>
      </DashboardLayout>
    );
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-xl font-bold text-gray-900 flex items-center gap-2">
              <Globe size={22} className="text-[#1B4F72]" /> {t('title')}
            </h1>
            <p className="text-sm text-gray-500">{t('subtitle')}</p>
          </div>
          <div className="flex bg-gray-100 rounded-xl p-1">
            <button
              onClick={() => setTab('pages')}
              className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 ${tab === 'pages' ? 'bg-white shadow-sm text-[#1B4F72]' : 'text-gray-500'}`}
            >
              <FileText size={14} /> {t('tabPages')}
            </button>
            <button
              onClick={() => setTab('settings')}
              className={`px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2 ${tab === 'settings' ? 'bg-white shadow-sm text-[#1B4F72]' : 'text-gray-500'}`}
            >
              <SettingsIcon size={14} /> {t('tabDomainSettings')}
            </button>
          </div>
        </div>

        {tab === 'pages' && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {DEFAULT_PAGE_TYPES.map(p => {
              const existing = pages.find(pg => pg.slug === p.slug);
              return (
                <div key={p.slug} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex flex-col justify-between">
                  <div>
                    <p className="font-semibold text-gray-900 text-sm mb-1">{p.labelBn}</p>
                    <p className="text-xs text-gray-400 mb-3">/{p.slug}</p>
                    <p className="text-xs text-gray-500 line-clamp-2 min-h-[2rem]">
                      {existing?.content ? existing.content.slice(0, 80) : t('noContentYet')}
                    </p>
                  </div>
                  <button
                    onClick={() => openEditor(existing || p)}
                    className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 border border-gray-200 rounded-lg text-xs font-medium text-[#1B4F72] hover:bg-blue-50"
                  >
                    <Edit2 size={12} /> {existing ? t('editBtn') : t('createBtn')}
                  </button>
                </div>
              );
            })}

            {/* Custom pages created by admin beyond the default 6 */}
            {pages.filter(p => p.pageType === 'custom').map(p => (
              <div key={p.id} className="bg-white rounded-xl border border-gray-100 shadow-sm p-4 flex flex-col justify-between">
                <div>
                  <p className="font-semibold text-gray-900 text-sm mb-1">{p.titleBn}</p>
                  <p className="text-xs text-gray-400 mb-3">/{p.slug}</p>
                  <p className="text-xs text-gray-500 line-clamp-2 min-h-[2rem]">{p.content.slice(0, 80)}</p>
                </div>
                <button
                  onClick={() => openEditor(p)}
                  className="mt-3 w-full flex items-center justify-center gap-1.5 py-2 border border-gray-200 rounded-lg text-xs font-medium text-[#1B4F72] hover:bg-blue-50"
                >
                <Edit2 size={12} /> {t('editBtn')}
                </button>
              </div>
            ))}

            <button
              onClick={() => openEditor({
                madrasahId: userData?.madrasahId || '', pageType: 'custom',
                slug: `custom-${Date.now()}`, titleBn: '', titleEn: '', content: '', imageUrl: '',
                status: 'active', createdAt: null, updatedAt: null,
                createdBy: userData?.id || '', updatedBy: userData?.id || '',
              })}
              className="border-2 border-dashed border-gray-200 rounded-xl p-4 flex flex-col items-center justify-center text-gray-400 hover:text-[#1B4F72] hover:border-[#1B4F72] transition-colors min-h-[140px]"
            >
              <Plus size={22} className="mb-1" />
              <span className="text-xs font-medium">{t('newCustomPage')}</span>
            </button>

            {fetching && <p className="text-xs text-gray-400 col-span-full">{tc('loading')}</p>}
          </div>
        )}

        {tab === 'pages' && (pageIndex > 0 || hasNextPage) && (
          <div className="flex items-center justify-between px-1 py-3 text-sm">
            <span className="text-gray-500">{t('pageShowingCount', { page: pageIndex + 1, shown: pages.length, total: totalPageCount })}</span>
            <div className="flex items-center gap-2">
              <button onClick={goToPrevPage} disabled={pageIndex === 0} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                <ChevronLeft size={14} /> {tc('previous')}
              </button>
              <button onClick={goToNextPage} disabled={!hasNextPage} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50">
                {tc('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}

        {tab === 'settings' && (
          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-6 max-w-xl space-y-5">
            <div>
              <p className="text-sm font-semibold text-gray-700 mb-1">{t('subdomainLabel')}</p>
              <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
                <Globe size={14} className="text-gray-400" />
                <span className="text-sm text-gray-700">
                  {(userData?.madrasahId || 'madrasa').toLowerCase().replace(/[^a-z0-9]/g, '')}.madrasasoft.com
                </span>
              </div>
              <p className="text-xs text-gray-400 mt-1">{t('subdomainHint')}</p>
            </div>
            <div>
              <p className="text-sm font-semibold text-gray-700 mb-1">{t('customDomainLabel')}</p>
              <input
                value={customDomain}
                onChange={e => setCustomDomain(e.target.value)}
                placeholder={t('customDomainPlaceholder')}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
              />
              <p className="text-xs text-gray-400 mt-1">
                {t('customDomainHint')}
              </p>
            </div>
            <button
              onClick={handleSaveDomain}
              disabled={savingDomain}
              className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-semibold hover:bg-[#154066] disabled:opacity-50"
            >
              <Save size={14} /> {savingDomain ? tc('saving') : tc('save')}
            </button>
          </div>
        )}
      </div>

      {/* ── Page Editor Modal with Live Preview ── */}
      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/50" onClick={() => setEditing(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
              <h2 className="font-bold text-gray-900">{t('pageEditTitle', { title: editing.titleBn || t('newPagePlaceholder') })}</h2>
              <button onClick={() => setEditing(null)} className="text-gray-400 hover:text-gray-600 p-3 -m-3" aria-label={tc('close')}>
                <X size={20} />
              </button>
            </div>
            <div className="grid md:grid-cols-2 gap-0">
              {/* Editor */}
              <div className="p-6 space-y-4 border-r border-gray-100">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('titleBnRequired')}</label>
                  <input
                    value={editing.titleBn}
                    onChange={e => setEditing({ ...editing, titleBn: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('titleEnLabel')}</label>
                  <input
                    value={editing.titleEn}
                    onChange={e => setEditing({ ...editing, titleEn: e.target.value })}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72]"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1 flex items-center gap-1">
                    <ImageIcon size={14} /> {t('pageImageLabel')}
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleImageUpload}
                    className="hidden"
                    id="cms-image-upload"
                  />
                  {editing.imageUrl ? (
                    <div className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={editing.imageUrl} alt="" className="w-16 h-16 object-cover rounded-lg border border-gray-200" />
                      <div className="flex-1 flex gap-2">
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          disabled={uploadingImage}
                          className="flex items-center gap-1.5 px-3 py-3 border border-gray-300 rounded-lg text-xs font-medium hover:bg-gray-50 disabled:opacity-50"
                        >
                          <Upload size={12} /> {t('changeImage')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing({ ...editing, imageUrl: '' })}
                          className="flex items-center gap-1.5 px-3 py-3 border border-red-200 text-red-600 rounded-lg text-xs font-medium hover:bg-red-50"
                        >
                          <X size={12} /> {t('removeImage')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploadingImage}
                      className="w-full border-2 border-dashed border-gray-200 rounded-xl p-4 flex flex-col items-center justify-center text-gray-400 hover:text-[#1B4F72] hover:border-[#1B4F72] transition-colors disabled:opacity-50"
                    >
                      {uploadingImage ? (
                        <>
                          <Loader2 size={20} className="animate-spin mb-1" />
                          <span className="text-xs">{tc('saving')} {uploadProgress}%</span>
                        </>
                      ) : (
                        <>
                          <Upload size={20} className="mb-1" />
                          <span className="text-xs font-medium">{t('uploadImage')}</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('contentRequired')}</label>
                  <textarea
                    value={editing.content}
                    onChange={e => setEditing({ ...editing, content: e.target.value })}
                    rows={10}
                    className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] resize-none"
                    placeholder={t('contentPlaceholder')}
                  />
                </div>
                <div className="flex gap-3">
                  <button
                    onClick={() => setShowPreview(!showPreview)}
                    className="lg:hidden flex-1 flex items-center justify-center gap-1.5 py-2 border border-gray-200 rounded-lg text-sm"
                  >
                    <Eye size={14} /> {t('previewBtn')}
                  </button>
                  <button
                    onClick={handleSave}
                    disabled={saving}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-semibold hover:bg-[#154066] disabled:opacity-50"
                  >
                    <Save size={14} /> {saving ? tc('saving') : tc('save')}
                  </button>
                </div>
              </div>

              {/* Live Preview */}
              <div className="p-6 bg-gray-50 hidden md:block">
                <p className="text-xs font-semibold text-gray-400 uppercase mb-3 flex items-center gap-1.5">
                  <Eye size={12} /> {t('livePreview')}
                </p>
                <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5 min-h-[300px]">
                  {editing.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={editing.imageUrl} alt={editing.titleBn} className="w-full h-32 object-cover rounded-lg mb-3" />
                  )}
                  <h3 className="text-lg font-bold text-[#1B4F72] mb-2">{editing.titleBn || t('titlePlaceholderPreview')}</h3>
                  <p className="text-sm text-gray-600 whitespace-pre-wrap">{editing.content || t('contentPlaceholderPreview')}</p>
                </div>
                <a
                  href="#"
                  onClick={e => e.preventDefault()}
                  className="mt-3 inline-flex items-center gap-1 text-xs text-gray-400"
                >
                  <ExternalLink size={11} /> {t('afterPublish', { slug: editing.slug })}
                </a>
              </div>
            </div>
          </div>
        </div>
      )}
    </DashboardLayout>
  );
}
