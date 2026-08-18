'use client';

// M09 — Certificate Templates Management
// Blueprint M09: Admin customize করতে পারবেন — TC minimum fields বাধ্যতামূলক

import { useState, useEffect, useCallback } from 'react';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { useLocale } from '@/contexts/LocaleContext';
import { useRouter } from 'next/navigation';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { useToast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Trash2 } from 'lucide-react';
import { getCertificateTemplates, createCertificateTemplate, deleteCertificateTemplate } from '@/services/certificate.service';
import type { CertificateTemplate, CertificateType } from '@/types/certificate.types';
import { DEFAULT_CERT_TYPES } from '@/constants/collections';

import { SkeletonList } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
// TC minimum fields (Blueprint M09)
const TC_FIELDS = [
  { key: 'studentNameBn', labelBn: 'ছাত্রের নাম (বাংলা)', labelEn: 'Student Name (Bangla)', type: 'text' as const,      required: true },
  { key: 'studentName',   labelBn: 'ছাত্রের নাম (ইংরেজি)', labelEn: 'Student Name',          type: 'text' as const,      required: true },
  { key: 'fathersNameBn', labelBn: 'পিতার নাম (বাংলা)',   labelEn: "Father's Name (Bangla)", type: 'text' as const,      required: true },
  { key: 'dateOfBirth',   labelBn: 'জন্ম তারিখ',           labelEn: 'Date of Birth',          type: 'date' as const,      required: true },
  { key: 'className',     labelBn: 'শ্রেণি',               labelEn: 'Class',                  type: 'text' as const,      required: true },
  { key: 'tcNumber',      labelBn: 'TC নম্বর',             labelEn: 'TC Number',              type: 'text' as const,      required: true },
  { key: 'issueDate',     labelBn: 'ইস্যু তারিখ',         labelEn: 'Issue Date',             type: 'date' as const,      required: true },
  { key: 'signature',     labelBn: 'মুহতামিমের স্বাক্ষর', labelEn: 'Principal Signature',    type: 'signature' as const, required: true },
];

const GENERAL_FIELDS = [
  { key: 'studentNameBn', labelBn: 'ছাত্রের নাম',   labelEn: 'Student Name', type: 'text' as const, required: true },
  { key: 'className',     labelBn: 'শ্রেণি',         labelEn: 'Class',        type: 'text' as const, required: true },
  { key: 'issueDate',     labelBn: 'ইস্যু তারিখ',   labelEn: 'Issue Date',   type: 'date' as const, required: true },
  { key: 'signature',     labelBn: 'মুহতামিমের স্বাক্ষর', labelEn: 'Signature', type: 'signature' as const, required: true },
];

export default function CertificateTemplatesPage() {
  const t = useTranslations('certificates');
  const tc = useTranslations('common');
  const { userData, loading, hasRole } = useAuth();
  const { locale } = useLocale();
  const router = useRouter();
  const { showToast } = useToast();

  const [templates, setTemplates] = useState<CertificateTemplate[]>([]);
  const [fetching, setFetching] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!loading && !hasRole('madrasa_admin', 'principal')) router.push('/dashboard');
  }, [loading, hasRole, router]);

  const loadTemplates = useCallback(async () => {
    if (!userData?.madrasahId) return;
    try {
      const tmplList = await getCertificateTemplates(userData.madrasahId);
      setTemplates(tmplList);
    } finally { setFetching(false); }
  }, [userData?.madrasahId]);

  useEffect(() => {
    if (userData?.madrasahId) loadTemplates().catch(() => showToast('error', t('loadFailed')));
  }, [userData?.madrasahId, loadTemplates, showToast, t]);

  const handleCreate = async (type: CertificateType, labelBn: string, labelEn: string) => {
    if (!userData) return;
    try {
      await createCertificateTemplate(userData.madrasahId!, userData.id, {
        type,
        typeName:   labelEn,
        typeNameBn: labelBn,
        isDefault:  true,
        fields:     type === 'tc' ? TC_FIELDS : GENERAL_FIELDS,
        design: {
          logoPosition:   'top-center',
          showBorder:     true,
          borderColor:    '#1B4F72',
          signatureLabel: 'মুহতামিম',
        },
      });
      showToast('success', t('templateAdded', { name: labelBn }));
      loadTemplates().catch(e => console.error(e));
    } catch { showToast('error', t('templateCreateFailed')); }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !userData) return;
    try {
      await deleteCertificateTemplate(deleteTarget, userData.id);
      showToast('success', t('templateDeleted'));
      setDeleteTarget(null);
      loadTemplates().catch(e => console.error(e));
    } catch { showToast('error', t('templateDeleteFailed')); }
  };

  return (
    <DashboardLayout>
      <div className="space-y-5">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">{t('templatesTitle')}</h1>
          <p className="text-sm text-gray-500 mt-1">{t('templatesSubtitle')}</p>
        </div>

        {/* Default Templates */}
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
          <p className="text-sm font-semibold text-blue-800 mb-3">{t('addDefaultTemplate')}</p>
          <div className="flex flex-wrap gap-2">
            {DEFAULT_CERT_TYPES.map(dt => {
              const exists = templates.some(tmplItem => tmplItem.type === dt.type);
              return (
                <button
                  key={dt.type}
                  onClick={() => !exists && handleCreate(dt.type as CertificateType, dt.labelBn, dt.labelEn)}
                  disabled={exists}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                    exists
                      ? 'bg-green-100 text-green-700 cursor-default'
                      : 'bg-white border border-blue-300 text-blue-700 hover:bg-blue-100'
                  }`}
                >
                  {exists ? '✓ ' : '+ '}{locale === 'bn' ? dt.labelBn : dt.labelEn}
                </button>
              );
            })}
          </div>
        </div>

        {/* Templates List */}
        {fetching ? (
          <div className="space-y-3"><SkeletonList count={3} height="h-20" rounded="rounded-xl" /></div>
        ) : templates.length === 0 ? (
          <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-12">
            <EmptyState title={t('noTemplatesYet')} />
          </div>
        ) : (
          <div className="grid gap-3">
            {templates.map(tmplItem => (
              <div key={tmplItem.id} className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="font-semibold text-gray-900">{tmplItem.typeNameBn}</h3>
                    <p className="text-sm text-gray-500">{tmplItem.typeName}</p>
                    <div className="flex flex-wrap gap-1 mt-3">
                      {tmplItem.fields.map(f => (
                        <span key={f.key} className="px-2 py-0.5 bg-gray-100 text-gray-600 text-xs rounded">
                          {locale === 'bn' ? f.labelBn : f.labelEn}{f.required && <span className="text-red-400 ml-0.5">*</span>}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {tmplItem.isDefault && <span className="px-2 py-0.5 bg-green-50 text-green-700 text-xs rounded-full">{t('defaultBadge')}</span>}
                    <button onClick={() => setDeleteTarget(tmplItem.id)} className="p-2.5 sm:p-1.5 min-w-11 min-h-11 sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg" aria-label={tc('delete')}>
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ConfirmDialog
        isOpen={!!deleteTarget}
        title={t('deleteTemplateTitle')}
        message={t('deleteTemplateMessage')}
        confirmLabel={tc('yes') + ', ' + tc('delete')}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
        variant="danger"
      />
    </DashboardLayout>
  );
}
