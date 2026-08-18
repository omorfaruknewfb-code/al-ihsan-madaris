'use client';

import { useRouter } from 'next/navigation';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useToast } from '@/components/ui/Toast';
import {
  collection, getDocs, query, where, addDoc, updateDoc, doc,
  serverTimestamp, orderBy, limit, startAfter,
  type QueryConstraint, type QueryDocumentSnapshot, type DocumentData,
} from 'firebase/firestore';
import { uploadToCloudinary } from '@/lib/cloudinary';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { COLLECTIONS } from '@/constants/collections';
import { getAggregateCount } from '@/lib/stats';
import {
  FolderOpen, Upload, Download, Trash2, Search, FileText,
  File, ImageIcon, X, Plus, Eye, Filter, Info, ChevronLeft, ChevronRight,
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { SkeletonGrid } from '@/components/ui/Skeleton';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';

// Blueprint M20 — T45 general_documents
// সব ধরনের ডকুমেন্ট: শিক্ষক/স্টাফ NID+Certificate, মাদ্রাসার Trade License+EIIN, সাধারণ ফাইল
//
// Blueprint R04 — Pagination + Free-text Search একসাথে সম্ভব নয় (cursor-based
// pagination নির্দিষ্ট index-ordered window দেয়, কিন্তু সম্পূর্ণ ডেটাসেটে search
// করতে সেই window-এর বাইরের document-ও লাগে)। সমাধান:
//   - সার্চ বক্স খালি থাকলে: cursor-based pagination (৫০/page) সক্রিয়
//   - সার্চ টাইপ করলে: pagination সাময়িক বন্ধ — সম্পূর্ণ (বা category-filtered)
//     ডেটাসেট থেকে client-side filter, এবং UI-তে note দেখানো হয়

const PAGE_SIZE = 50;
type Cursors = Array<QueryDocumentSnapshot<DocumentData> | null>;

interface GeneralDocument {
  id: string;
  madrasahId: string;
  title: string;
  description?: string;
  category: string;       // teacher_doc | staff_doc | madrasa_doc | general
  subCategory?: string;   // nid | certificate | license | eiin | other
  relatedPersonId?: string;
  relatedPersonName?: string;
  fileUrl: string;
  fileName: string;
  fileType: string;       // mime type
  fileSize: number;       // bytes
  storagePath: string;    // Firebase Storage path
  uploadedBy: string;
  status: 'active' | 'deleted';
  createdAt: unknown;
  updatedAt: unknown;
  createdBy: string;
  updatedBy: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function FileIcon({ type }: { type: string }) {
  if (type.startsWith('image/')) return <ImageIcon size={20} className="text-pink-500" />;
  if (type === 'application/pdf') return <FileText size={20} className="text-red-500" />;
  return <File size={20} className="text-gray-500" />;
}

export default function DocumentsPage() {
  const t = useTranslations('documents');
  const tc = useTranslations('common');
  const { userData, loading: authLoading, hasRole } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!authLoading && !hasRole('madrasa_admin', 'principal')) {
      router.push('/dashboard');
    }
  }, [authLoading, hasRole, router]);

  const DOC_CATEGORIES = useMemo(() => [
    { value: 'teacher_doc', label: t('catTeacherDoc'), color: 'bg-blue-100 text-blue-700' },
    { value: 'staff_doc', label: t('catStaffDoc'), color: 'bg-green-100 text-green-700' },
    { value: 'madrasa_doc', label: t('catMadrasaDoc'), color: 'bg-purple-100 text-purple-700' },
    { value: 'general', label: t('catGeneral'), color: 'bg-gray-100 text-gray-700' },
  ], [t]);

  const [docs, setDocs] = useState<GeneralDocument[]>([]);       // paginated mode — বর্তমান page
  const [searchResults, setSearchResults] = useState<GeneralDocument[]>([]); // search mode — সম্পূর্ণ (বা category-filtered) dataset
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCat, setFilterCat] = useState('');
  const [showUpload, setShowUpload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GeneralDocument | null>(null);
  const { showToast } = useToast();

  const isSearchMode = search.trim().length > 0;

  // Pagination — Blueprint R04 (সার্চ বক্স খালি থাকলে সক্রিয়)
  const [pageCursors, setPageCursors] = useState<Cursors>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasNextPage, setHasNextPage] = useState(false);

  // Category কার্ড Count — Server-side Aggregation Query, pagination/search-নিরপেক্ষ (R04)
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});

  // Form state
  const [form, setForm] = useState({
    title: '',
    description: '',
    category: 'general',
    subCategory: 'other',
    relatedPersonName: '',
  });

  const [categoryCountsLoaded, setCategoryCountsLoaded] = useState(false);

  // প্রতিটি Category-এর Total Count — সম্পূর্ণ Collection-এর উপর Aggregation, pagination-এর প্রভাবমুক্ত (R04)
  const fetchCategoryCounts = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const counts = await Promise.all(
        DOC_CATEGORIES.map(c => getAggregateCount(db, COLLECTIONS.GENERAL_DOCUMENTS, mid, [where('category', '==', c.value)]))
      );
      setCategoryCounts(Object.fromEntries(DOC_CATEGORIES.map((c, i) => [c.value, counts[i]])));
    } finally {
      setCategoryCountsLoaded(true);
    }
  }, [userData?.madrasahId, DOC_CATEGORIES]);

  // Paginated fetch — শুধু সার্চ বক্স খালি থাকলে সক্রিয়
  const fetchPaginated = useCallback(async (targetPageIndex: number = 0, cursors: Cursors = pageCursors, category: string = filterCat) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const cursor = cursors[targetPageIndex] || null;
      const constraints: QueryConstraint[] = [where('madrasahId', '==', mid), where('status', '==', 'active')];
      if (category) constraints.push(where('category', '==', category));
      const baseQuery = [collection(db, COLLECTIONS.GENERAL_DOCUMENTS), ...constraints, orderBy('createdAt', 'desc')] as const;
      const q = cursor ? query(...baseQuery, startAfter(cursor), limit(PAGE_SIZE)) : query(...baseQuery, limit(PAGE_SIZE));
      const snap = await getDocs(q);
      setDocs(snap.docs.map(d => ({ id: d.id, ...d.data() })) as GeneralDocument[]);
      setHasNextPage(snap.docs.length === PAGE_SIZE);
      const lastDoc = snap.docs[snap.docs.length - 1] || null;
      setPageCursors(prev => { const next = [...prev]; next[targetPageIndex + 1] = lastDoc; return next; });
      setPageIndex(targetPageIndex);
    } finally {
      setLoading(false);
    }
  }, [userData?.madrasahId, filterCat, pageCursors]);

  // Search mode fetch — সম্পূর্ণ (বা category-filtered) dataset, pagination ছাড়া
  const fetchSearchDataset = useCallback(async (category: string = filterCat) => {
    if (!userData?.madrasahId) return;
    try {
      const mid = userData.madrasahId;
      const constraints: QueryConstraint[] = [where('madrasahId', '==', mid), where('status', '==', 'active')];
      if (category) constraints.push(where('category', '==', category));
      const snap = await getDocs(query(collection(db, COLLECTIONS.GENERAL_DOCUMENTS), ...constraints, orderBy('createdAt', 'desc')));
      setSearchResults(snap.docs.map(d => ({ id: d.id, ...d.data() })) as GeneralDocument[]);
    } finally {
      setLoading(false);
    }
  }, [userData?.madrasahId, filterCat]);

  useEffect(() => {
    if (userData?.madrasahId) fetchCategoryCounts().catch(e => console.error('Category count fetch failed', e));
  }, [userData?.madrasahId, fetchCategoryCounts]);

  useEffect(() => {
    if (!userData?.madrasahId || isSearchMode) return;
    fetchPaginated(0, [null], filterCat).catch(e => { console.error(e); showToast('error', t('loadError')); });
  }, [userData?.madrasahId, filterCat, isSearchMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!userData?.madrasahId || !isSearchMode) return;
    fetchSearchDataset(filterCat).catch(e => { console.error(e); showToast('error', t('loadError')); });
  }, [userData?.madrasahId, filterCat, isSearchMode]); // eslint-disable-line react-hooks/exhaustive-deps

  const goToNextPage = () => hasNextPage && fetchPaginated(pageIndex + 1, pageCursors, filterCat).catch(e => { console.error(e); showToast('error', t('loadError')); });
  const goToPrevPage = () => pageIndex > 0 && fetchPaginated(pageIndex - 1, pageCursors, filterCat).catch(e => { console.error(e); showToast('error', t('loadError')); });

  const refreshAfterMutation = () => {
    fetchCategoryCounts().catch(e => console.error('Category count fetch failed', e));
    if (isSearchMode) fetchSearchDataset(filterCat).catch(e => { console.error(e); showToast('error', t('loadError')); });
    else fetchPaginated(0, [null], filterCat).catch(e => { console.error(e); showToast('error', t('loadError')); });
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // max 10MB
    if (file.size > 10 * 1024 * 1024) {
      showToast('error', t('fileSizeLimitError'));
      return;
    }
    setSelectedFile(file);
    if (!form.title) setForm(f => ({ ...f, title: file.name.replace(/\.[^/.]+$/, '') }));
  };

  const handleUpload = async () => {
    if (!userData?.madrasahId || !selectedFile) return;
    setUploading(true);
    setUploadProgress(0);
    try {
      // শূন্য-খরচ Migration — Firebase Storage বদলে Cloudinary (দেখুন src/lib/cloudinary.ts)
      const storagePath = `al-ihsan/madrasas/${userData.madrasahId}/documents`;
      const fileUrl = await uploadToCloudinary(
        selectedFile,
        storagePath,
        (pct) => setUploadProgress(pct)
      );

      await addDoc(collection(db, COLLECTIONS.GENERAL_DOCUMENTS), {
        madrasahId: userData.madrasahId,
        title: form.title || selectedFile.name,
        description: form.description,
        category: form.category,
        subCategory: form.subCategory,
        relatedPersonName: form.relatedPersonName,
        fileUrl,
        fileName: selectedFile.name,
        fileType: selectedFile.type,
        fileSize: selectedFile.size,
        storagePath,
        uploadedBy: userData.id,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: userData.id,
        updatedBy: userData.id,
      });

      showToast('success', t('uploadSuccess'));
      setShowUpload(false);
      setSelectedFile(null);
      setForm({ title: '', description: '', category: 'general', subCategory: 'other', relatedPersonName: '' });
      refreshAfterMutation();
    } catch {
      showToast('error', t('uploadFailed'));
    } finally {
      setUploading(false);
      setUploadProgress(0);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !userData?.madrasahId) return;
    try {
      // Blueprint soft-delete নীতি: Storage-এর আসল ফাইল সাথে সাথে মোছা হয় না (NID/সনদের
      // মতো PII ভুলে ডিলিট হলে Legal ঝামেলা হতে পারে)। শুধু Firestore metadata soft-delete
      // হয়; আসল ফাইল ৯০ দিন পরে scheduled Cloud Function (purgeDeletedDocuments) auto-purge করে।
      await updateDoc(doc(db, COLLECTIONS.GENERAL_DOCUMENTS, deleteTarget.id), {
        status: 'deleted',
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        updatedBy: userData.id,
      });
      showToast('success', t('documentDeleted'));
      setDeleteTarget(null);
      refreshAfterMutation();
    } catch {
      showToast('error', t('deleteFailed'));
    }
  };

  // Search mode: সম্পূর্ণ (category-filtered) dataset থেকে client-side title/person filter
  // Paginated mode: filterCat আগেই server-side query-তে প্রয়োগ হয়েছে, docs ইতিমধ্যে সেই category-র
  const displayList = (isSearchMode ? searchResults : docs).filter(d => {
    const matchSearch = !isSearchMode || !search ||
      d.title.toLowerCase().includes(search.toLowerCase()) ||
      (d.relatedPersonName || '').toLowerCase().includes(search.toLowerCase());
    return matchSearch;
  });

  const getCatInfo = (cat: string) => DOC_CATEGORIES.find(c => c.value === cat) || DOC_CATEGORIES[3];

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{t('title')}</h1>
            <p className="text-sm text-gray-500 mt-1">{t('subtitle')}</p>
          </div>
          <button
            onClick={() => setShowUpload(true)}
            className="flex items-center gap-2 px-4 py-2 bg-[#1B4F72] text-white rounded-lg hover:bg-[#154060] text-sm font-medium"
          >
            <Plus size={16} /> {t('newDocument')}
          </button>
        </div>

        {/* Stats — Server-side Aggregation Query (R04), pagination/search-নিরপেক্ষ */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {DOC_CATEGORIES.map(cat => (
            <div key={cat.value} className="bg-white rounded-xl border border-gray-200 p-4">
              <p className="text-2xl font-bold text-gray-900">{categoryCountsLoaded ? (categoryCounts[cat.value] ?? 0) : '...'}</p>
              <p className="text-xs text-gray-500 mt-1">{cat.label}</p>
            </div>
          ))}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full pl-9 pr-4 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
            />
          </div>
          <div className="relative">
            <Filter size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <select
              value={filterCat}
              onChange={e => setFilterCat(e.target.value)}
              className="pl-9 pr-8 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
            >
              <option value="">{t('allTypes')}</option>
              {DOC_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>
        </div>

        {/* Search mode note — pagination বন্ধ থাকার নোটিশ */}
        {isSearchMode && (
          <div className="flex items-center gap-2 bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 text-xs text-blue-700">
            <Info size={14} className="flex-shrink-0" />
            <span>{t('searchModeNote', { category: filterCat ? getCatInfo(filterCat).label + ' ' + t('categoryTypeSuffix') : t('allDocsSuffix') })}</span>
          </div>
        )}

        {/* Document List */}
        {loading ? (
          <SkeletonGrid count={4} cols="grid-cols-1" gap="gap-3" height="h-16" />
        ) : displayList.length === 0 ? (
          <EmptyState icon={FolderOpen} title={t('noDocumentsFound')} description={t('uploadHint')} />
        ) : (
          <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
            {displayList.map(d => {
              const catInfo = getCatInfo(d.category);
              return (
                <div key={d.id} className="flex items-center gap-4 px-4 py-3 hover:bg-gray-50">
                  <div className="flex-shrink-0">
                    <FileIcon type={d.fileType} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">{d.title}</p>
                    <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${catInfo.color}`}>
                        {catInfo.label}
                      </span>
                      {d.relatedPersonName && (
                        <span className="text-xs text-gray-500">{d.relatedPersonName}</span>
                      )}
                      <span className="text-xs text-gray-400">{formatFileSize(d.fileSize)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <a
                      href={d.fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded"
                      title={t('viewTitle')} aria-label={t('viewTitle')}
                    >
                      <Eye size={16} />
                    </a>
                    <a
                      href={d.fileUrl}
                      download={d.fileName}
                      className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-500 hover:text-green-600 hover:bg-green-50 rounded"
                      title={t('downloadTitle')} aria-label={t('downloadTitle')}
                    >
                      <Download size={16} />
                    </a>
                    <button
                      onClick={() => setDeleteTarget(d)}
                      className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-500 hover:text-red-600 hover:bg-red-50 rounded"
                      title={t('deleteTitle')} aria-label={t('deleteTitle')}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination — Blueprint R04 (শুধু সার্চ বক্স খালি থাকলে) */}
        {!isSearchMode && (
          <div className="flex items-center justify-between px-1 text-sm">
            <span className="text-gray-500">{t('pageInfo', { page: pageIndex + 1, count: docs.length })}</span>
            <div className="flex items-center gap-2">
              <button onClick={goToPrevPage} disabled={pageIndex === 0 || loading} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 bg-white">
                <ChevronLeft size={14} /> {tc('previous')}
              </button>
              <button onClick={goToNextPage} disabled={!hasNextPage || loading} className="flex items-center gap-1 px-3 py-3 border border-gray-200 rounded-lg text-gray-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 bg-white">
                {tc('next')} <ChevronRight size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Upload Modal */}
        {showUpload && (
          <UploadModal
            form={form}
            setForm={setForm}
            selectedFile={selectedFile}
            uploading={uploading}
            uploadProgress={uploadProgress}
            onFileSelect={handleFileSelect}
            onClose={() => { setShowUpload(false); setSelectedFile(null); }}
            onUpload={handleUpload}
          />
        )}

        {/* Delete Confirm — shared ConfirmDialog (Blueprint v1.1 §6.3) */}
        <ConfirmDialog
          isOpen={!!deleteTarget}
          title={t('deleteDocTitle')}
          message={deleteTarget ? t('deleteDocMessage', { title: deleteTarget.title }) : ''}
          confirmLabel={`${tc('yes')}, ${tc('delete')}`}
          cancelLabel={tc('cancel')}
          onConfirm={handleDelete}
          onCancel={() => setDeleteTarget(null)}
          variant="danger"
        />
      </div>
    </DashboardLayout>
  );
}

// আপলোড ফর্ম Modal — আলাদা component হিসেবে বের করা হয়েছে যাতে মূল component ছোট থাকে
function UploadModal({
  form, setForm, selectedFile, uploading, uploadProgress, onFileSelect, onClose, onUpload,
}: {
  form: { title: string; description: string; category: string; subCategory: string; relatedPersonName: string };
  setForm: React.Dispatch<React.SetStateAction<{ title: string; description: string; category: string; subCategory: string; relatedPersonName: string }>>;
  selectedFile: File | null;
  uploading: boolean;
  uploadProgress: number;
  onFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onClose: () => void;
  onUpload: () => void;
}) {
  const t = useTranslations('documents');
  const tc = useTranslations('common');

  const DOC_CATEGORIES = [
    { value: 'teacher_doc', label: t('catTeacherDoc') },
    { value: 'staff_doc', label: t('catStaffDoc') },
    { value: 'madrasa_doc', label: t('catMadrasaDoc') },
    { value: 'general', label: t('catGeneral') },
  ];

  const SUB_CATEGORIES: Record<string, Array<{ value: string; label: string }>> = {
    teacher_doc: [
      { value: 'nid', label: t('subNid') },
      { value: 'certificate', label: t('subCertificateTeacher') },
      { value: 'other', label: t('subOther') },
    ],
    staff_doc: [
      { value: 'nid', label: t('subNid') },
      { value: 'certificate', label: t('subCertificateStaff') },
      { value: 'other', label: t('subOther') },
    ],
    madrasa_doc: [
      { value: 'trade_license', label: t('subTradeLicense') },
      { value: 'eiin', label: t('subEiin') },
      { value: 'registration', label: t('subRegistration') },
      { value: 'other', label: t('subOther') },
    ],
    general: [
      { value: 'other', label: t('subGeneralFile') },
    ],
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl w-full max-w-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b">
          <h2 className="font-semibold text-gray-900">{t('uploadModalTitle')}</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 p-3 -m-3" aria-label={tc('close')}>
            <X size={20} />
          </button>
        </div>
        <div className="p-6 space-y-4">
          {/* File picker */}
          <label className="border-2 border-dashed border-gray-300 rounded-xl p-6 text-center cursor-pointer hover:border-[#1B4F72] hover:bg-blue-50 transition-colors block">
            <Upload size={32} className="mx-auto text-gray-400 mb-2" />
            {selectedFile ? (
              <div>
                <p className="text-sm font-medium text-gray-800">{selectedFile.name}</p>
                <p className="text-xs text-gray-500">{formatFileSize(selectedFile.size)}</p>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium text-gray-700">{t('chooseFile')}</p>
                <p className="text-xs text-gray-500 mt-1">{t('fileTypeHint')}</p>
              </div>
            )}
            <input type="file" className="hidden" onChange={onFileSelect}
              accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx" />
          </label>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('titleRequired')}</label>
            <input
              value={form.title}
              onChange={e => setForm(f => ({ ...f, title: e.target.value }))}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
              placeholder={t('titlePlaceholder')}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('typeRequired')}</label>
              <select
                value={form.category}
                onChange={e => setForm(f => ({ ...f, category: e.target.value, subCategory: 'other' }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
              >
                {DOC_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('subTypeLabel')}</label>
              <select
                value={form.subCategory}
                onChange={e => setForm(f => ({ ...f, subCategory: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
              >
                {(SUB_CATEGORIES[form.category] || SUB_CATEGORIES.general).map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </div>
          </div>

          {(form.category === 'teacher_doc' || form.category === 'staff_doc') && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">{t('relatedPersonName')}</label>
              <input
                value={form.relatedPersonName}
                onChange={e => setForm(f => ({ ...f, relatedPersonName: e.target.value }))}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72]"
                placeholder={t('relatedPersonPlaceholder')}
              />
            </div>
          )}

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">{t('descriptionOptional')}</label>
            <textarea
              value={form.description}
              onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              rows={2}
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:ring-2 focus:ring-[#1B4F72] resize-none"
              placeholder={t('descriptionPlaceholder')}
            />
          </div>

          {uploading && (
            <div>
              <div className="flex justify-between text-xs text-gray-600 mb-1">
                <span>{t('uploading')}</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="w-full bg-gray-200 rounded-full h-2">
                <div className="bg-[#1B4F72] h-2 rounded-full transition-all" style={{ width: `${uploadProgress}%` }} />
              </div>
            </div>
          )}

          <div className="flex gap-3">
            <button
              onClick={onClose}
              className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-sm text-gray-700 hover:bg-gray-50"
              disabled={uploading}
            >
              {tc('cancel')}
            </button>
            <button
              onClick={onUpload}
              disabled={!selectedFile || !form.title || uploading}
              className="flex-1 px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#154060] disabled:opacity-50"
            >
              {uploading ? `${t('uploading')} ${uploadProgress}%` : t('uploadBtn')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
