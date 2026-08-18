'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useRouter } from 'next/navigation';
import { collection, getDocs, addDoc, updateDoc, doc, serverTimestamp } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { SkeletonGrid } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { Package } from '@/types';
import {
  Package as PackageIcon, Plus, Pencil, Trash2, X, CheckCircle2,
  Users, GraduationCap, Globe, FileText, AlertCircle, CheckCircle,
} from 'lucide-react';

type FormState = {
  name: string;
  nameBangla: string;
  price: number;
  currency: string;
  duration: number;
  studentLimit: number;
  teacherLimit: number;
  websiteCMS: boolean;
  customReports: number;
  features: string[];
};

const EMPTY_FORM: FormState = {
  name: '',
  nameBangla: '',
  price: 0,
  currency: 'BDT',
  duration: 12,
  studentLimit: 100,
  teacherLimit: 20,
  websiteCMS: false,
  customReports: 10,
  features: [],
};

export default function PackagesPage() {
  const t = useTranslations('superAdmin.packages');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const router = useRouter();

  const [packages, setPackages] = useState<Package[]>([]);
  const [fetching, setFetching] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<FormState>(EMPTY_FORM);
  const [featureInput, setFeatureInput] = useState('');
  const [saving, setSaving] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<Package | null>(null);
  const [deleting, setDeleting] = useState(true);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!loading && !hasRole('super_admin', 'platform_admin')) {
      router.push('/dashboard');
    }
  }, [userData, loading, hasRole, router]);

  const fetchPackages = useCallback(async () => {
    try {
      const snapshot = await getDocs(collection(db, 'packages'));
      const packagesData = snapshot.docs
        .map(d => ({ id: d.id, ...d.data() } as Package))
        .filter(p => (p as unknown as { status?: string }).status !== 'deleted');
      packagesData.sort((a, b) => a.price - b.price);
      setPackages(packagesData);
    } finally {
      setFetching(false);
    }
  }, []);

  useEffect(() => {
    fetchPackages().catch(error => {
      console.error('Error fetching packages:', error);
      setNotice({ type: 'error', text: t('notices.loadFailed') });
    });
  }, [fetchPackages, t]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  const openCreateForm = () => {
    setEditingId(null);
    setFormData(EMPTY_FORM);
    setFeatureInput('');
    setShowForm(true);
  };

  const openEditForm = (pkg: Package) => {
    setEditingId(pkg.id);
    setFormData({
      name: pkg.name,
      nameBangla: pkg.nameBangla,
      price: pkg.price,
      currency: pkg.currency,
      duration: pkg.duration,
      studentLimit: pkg.studentLimit,
      teacherLimit: pkg.teacherLimit,
      websiteCMS: pkg.websiteCMS,
      customReports: pkg.customReports,
      features: [...(pkg.features || [])],
    });
    setFeatureInput('');
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingId) {
        await updateDoc(doc(db, 'packages', editingId), {
          ...formData,
          updatedAt: serverTimestamp(),
          updatedBy: userData?.id || '',
        });
        setNotice({ type: 'success', text: t('notices.updated') });
      } else {
        await addDoc(collection(db, 'packages'), {
          ...formData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          createdBy: userData?.id || '',
          updatedBy: userData?.id || '',
          status: 'active' as const,
        });
        setNotice({ type: 'success', text: t('notices.created') });
      }
      setShowForm(false);
      setEditingId(null);
      setFormData(EMPTY_FORM);
      fetchPackages();
    } catch (error) {
      console.error('Error saving package:', error);
      setNotice({ type: 'error', text: t('notices.saveFailed') });
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      await updateDoc(doc(db, 'packages', deleteTarget.id), {
        status: 'deleted',
        updatedAt: serverTimestamp(),
        updatedBy: userData?.id || '',
      });
      setNotice({ type: 'success', text: t('notices.deleted', { name: deleteTarget.nameBangla }) });
      setDeleteTarget(null);
      fetchPackages();
    } catch (error) {
      console.error('Error deleting package:', error);
      setNotice({ type: 'error', text: t('notices.deleteFailed') });
    } finally {
      setDeleting(false);
    }
  };

  const addFeature = () => {
    if (featureInput.trim()) {
      setFormData(prev => ({ ...prev, features: [...prev.features, featureInput.trim()] }));
      setFeatureInput('');
    }
  };

  const removeFeature = (index: number) => {
    setFormData(prev => ({ ...prev, features: prev.features.filter((_, i) => i !== index) }));
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center h-64">
          <div className="w-10 h-10 border-4 border-[#1B4F72] border-t-transparent rounded-full animate-spin" />
        </div>
      </DashboardLayout>
    );
  }

  const PACKAGE_ACCENTS = ['border-blue-200', 'border-[#1B4F72]/30', 'border-amber-200', 'border-purple-200'];

  return (
    <DashboardLayout>
      <div className="space-y-6">

        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <PackageIcon size={22} className="text-[#1B4F72]" /> {t('headerTitle')}
            </h1>
            <p className="text-sm text-gray-500 mt-1">{t('headerSubtitle')}</p>
          </div>
          <button
            onClick={openCreateForm}
            className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2.5 rounded-lg text-sm font-medium hover:bg-[#163f5c] transition-colors"
          >
            <Plus size={16} /> {t('newPackage')}
          </button>
        </div>

        {notice && (
          <div className={`flex items-center gap-2 px-4 py-3 rounded-lg text-sm ${
            notice.type === 'success' ? 'bg-green-50 text-green-700 border border-green-200' : 'bg-red-50 text-red-700 border border-red-200'
          }`}>
            {notice.type === 'success' ? <CheckCircle size={16} /> : <AlertCircle size={16} />}
            {notice.text}
          </div>
        )}

        {fetching ? (
          <SkeletonGrid count={3} cols="grid-cols-1 md:grid-cols-3" gap="gap-5" height="h-72" />
        ) : packages.length === 0 ? (
          <div className="bg-white rounded-xl border border-gray-100">
            <EmptyState
              icon={PackageIcon}
              title={t('noPackages')}
              action={{ label: t('createFirst'), onClick: openCreateForm }}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {packages.map((pkg, idx) => (
              <div
                key={pkg.id}
                className={`bg-white rounded-xl shadow-sm border-2 ${PACKAGE_ACCENTS[idx % PACKAGE_ACCENTS.length]} p-6 flex flex-col`}
              >
                <div className="flex items-start justify-between mb-1">
                  <div>
                    <h3 className="text-lg font-bold text-gray-900">{pkg.nameBangla}</h3>
                    <p className="text-xs text-gray-400">{pkg.name}</p>
                  </div>
                  {pkg.price === 0 && (
                    <span className="text-xs font-medium px-2 py-1 rounded-full bg-blue-50 text-blue-600">Trial</span>
                  )}
                </div>

                <p className="mt-3 text-3xl font-bold text-[#1B4F72]">
                  {pkg.price === 0 ? t('free') : `৳${pkg.price.toLocaleString('bn-BD')}`}
                  {pkg.price > 0 && <span className="text-sm font-normal text-gray-400"> /{pkg.duration} {t('perMonthSuffix')}</span>}
                </p>

                <ul className="mt-4 space-y-2 flex-1">
                  <li className="flex items-center text-sm text-gray-600 gap-2">
                    <Users size={14} className="text-gray-400" />
                    {pkg.studentLimit.toLocaleString('bn-BD')} {t('studentLimitSuffix')}
                  </li>
                  <li className="flex items-center text-sm text-gray-600 gap-2">
                    <GraduationCap size={14} className="text-gray-400" />
                    {pkg.teacherLimit.toLocaleString('bn-BD')} {t('teacherLimitSuffix')}
                  </li>
                  <li className="flex items-center text-sm text-gray-600 gap-2">
                    <FileText size={14} className="text-gray-400" />
                    {pkg.customReports} {t('customReportsSuffix')}
                  </li>
                  {pkg.websiteCMS && (
                    <li className="flex items-center text-sm text-gray-600 gap-2">
                      <Globe size={14} className="text-gray-400" /> {t('websiteCMSIncluded')}
                    </li>
                  )}
                  {pkg.features?.map((feature, index) => (
                    <li key={index} className="flex items-center text-sm text-gray-600 gap-2">
                      <CheckCircle2 size={14} className="text-green-500 flex-shrink-0" />
                      {feature}
                    </li>
                  ))}
                </ul>

                <div className="mt-5 flex gap-2 pt-4 border-t border-gray-100">
                  <button
                    onClick={() => openEditForm(pkg)}
                    className="flex-1 flex items-center justify-center gap-1.5 border border-gray-200 text-gray-700 py-2 rounded-lg text-sm font-medium hover:bg-gray-50"
                  >
                    <Pencil size={14} /> {t('edit')}
                  </button>
                  <button
                    onClick={() => setDeleteTarget(pkg)}
                    className="flex-1 flex items-center justify-center gap-1.5 border border-red-200 text-red-600 py-2 rounded-lg text-sm font-medium hover:bg-red-50"
                  >
                    <Trash2 size={14} /> {t('delete')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {showForm && (
          <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-xl p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-lg font-bold text-gray-900">
                  {editingId ? t('form.editTitle') : t('form.createTitle')}
                </h2>
                <button onClick={() => setShowForm(false)} className="text-gray-400 hover:text-gray-600 p-3 -m-3" aria-label={tc('close')}>
                  <X size={20} />
                </button>
              </div>
              <form onSubmit={handleSubmit}>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.nameEnglish')}</label>
                    <input
                      type="text"
                      required
                      value={formData.name}
                      onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.nameBangla')}</label>
                    <input
                      type="text"
                      required
                      value={formData.nameBangla}
                      onChange={(e) => setFormData({ ...formData, nameBangla: e.target.value })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.price')}</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={formData.price}
                      onChange={(e) => setFormData({ ...formData, price: Number(e.target.value) })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.currency')}</label>
                    <select
                      value={formData.currency}
                      onChange={(e) => setFormData({ ...formData, currency: e.target.value })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    >
                      <option value="BDT">BDT</option>
                      <option value="USD">USD</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.duration')}</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={formData.duration}
                      onChange={(e) => setFormData({ ...formData, duration: Number(e.target.value) })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.studentLimit')}</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={formData.studentLimit}
                      onChange={(e) => setFormData({ ...formData, studentLimit: Number(e.target.value) })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.teacherLimit')}</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={formData.teacherLimit}
                      onChange={(e) => setFormData({ ...formData, teacherLimit: Number(e.target.value) })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.customReports')}</label>
                    <input
                      type="number"
                      min={0}
                      required
                      value={formData.customReports}
                      onChange={(e) => setFormData({ ...formData, customReports: Number(e.target.value) })}
                      className="block w-full px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                  </div>
                </div>

                <div className="mt-4">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={formData.websiteCMS}
                      onChange={(e) => setFormData({ ...formData, websiteCMS: e.target.checked })}
                      className="rounded text-[#1B4F72] focus:ring-[#1B4F72]"
                    />
                    <span className="text-sm font-medium text-gray-700">{t('form.websiteCMSCheckbox')}</span>
                  </label>
                </div>

                <div className="mt-4">
                  <label className="block text-sm font-medium text-gray-700 mb-1">{t('form.featuresLabel')}</label>
                  <div className="flex">
                    <input
                      type="text"
                      value={featureInput}
                      onChange={(e) => setFeatureInput(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addFeature(); } }}
                      placeholder={t('form.featuresPlaceholder')}
                      className="flex-1 px-3 py-2 border border-gray-300 rounded-l-lg focus:ring-2 focus:ring-[#1B4F72]/30 focus:border-[#1B4F72] outline-none"
                    />
                    <button
                      type="button"
                      onClick={addFeature}
                      className="bg-[#1B4F72] text-white px-4 py-2 rounded-r-lg hover:bg-[#163f5c] text-sm font-medium"
                    >
                      {t('form.addFeature')}
                    </button>
                  </div>
                  {formData.features.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {formData.features.map((feature, index) => (
                        <div key={index} className="flex items-center justify-between bg-gray-50 px-3 py-2 rounded-lg">
                          <span className="text-sm text-gray-700">{feature}</span>
                          <button
                            type="button"
                            onClick={() => removeFeature(index)}
                            className="text-red-500 hover:text-red-700 p-4 -m-4"
                           aria-label={tc('close')}>
                            <X size={14} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-6 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setShowForm(false)}
                    className="px-4 py-2 border border-gray-300 rounded-lg text-sm font-medium hover:bg-gray-50"
                  >
                    {tc('cancel')}
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 bg-[#1B4F72] text-white rounded-lg text-sm font-medium hover:bg-[#163f5c] disabled:opacity-60"
                  >
                    {saving ? t('form.saving') : editingId ? t('form.update') : t('form.create')}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        <ConfirmDialog
          isOpen={!!deleteTarget}
          title={t('deleteDialog.title')}
          message={t('deleteDialog.message', { name: deleteTarget?.nameBangla || "" })}
          confirmLabel={deleting ? t('deleteDialog.deleting') : t('deleteDialog.confirm')}
          variant="danger"
          onConfirm={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      </div>
    </DashboardLayout>
  );
}
