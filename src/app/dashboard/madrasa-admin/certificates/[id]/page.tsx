'use client';

// M09 — সনদ বিস্তারিত ও প্রিন্ট
// Blueprint M09: বাংলা Font Embed বাধ্যতামূলক, Print-এ Sidebar/Navbar hide

import { useState, useEffect, use } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useAuth } from '@/contexts/AuthContext';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { Printer } from 'lucide-react';
import { getIssuedCertificateById, getCertificateTemplateById } from '@/services/certificate.service';
import type { IssuedCertificate, CertificateTemplate } from '@/types/certificate.types';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { COLLECTIONS } from '@/constants/collections';
import { SkeletonList } from '@/components/ui/Skeleton';

interface Props { params: Promise<{ id: string }> }

export default function CertificateDetailPage({ params }: Props) {
  const { id } = use(params);
  const { userData } = useAuth();
  const t = useTranslations('certificates');

  const TYPE_LABEL: Record<string, string> = {
    tc: t('typeTc'), testimonial: t('typeTestimonial'),
    character: t('typeCharacter'), custom: t('certGeneric'),
  };
  const [cert, setCert]     = useState<IssuedCertificate | null>(null);
  const [tmpl, setTmpl]     = useState<CertificateTemplate | null>(null);
  const [madrasaName, setMadrasaName] = useState(t('brandFallback'));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const c = await getIssuedCertificateById(id);
        if (c) {
          setCert(c);
          const foundTmpl = await getCertificateTemplateById(c.templateId);
          setTmpl(foundTmpl);
        }
        if (userData?.madrasahId) {
          const setSnap = await getDocs(query(collection(db, COLLECTIONS.SETTINGS), where('madrasahId', '==', userData.madrasahId)));
          if (!setSnap.empty) {
            const s = setSnap.docs[0].data() as { nameBangla?: string; name?: string };
            setMadrasaName(s.nameBangla || s.name || t('brandFallback'));
          }
        }
      } catch (e) { console.error(e); }
      finally { setLoading(false); }
    };
    load();
  }, [id, userData?.madrasahId, t]);

  if (loading) return (
    <DashboardLayout>
      <SkeletonList count={5} height="h-12" rounded="rounded" gap="space-y-4" />
    </DashboardLayout>
  );

  if (!cert) return (
    <DashboardLayout>
      <div className="text-center py-16">
        <p className="text-gray-500">{t('notFound')}</p>
        <Link href="/dashboard/madrasa-admin/certificates" className="text-[#1B4F72] text-sm mt-2 inline-block">{t('goBack')}</Link>
      </div>
    </DashboardLayout>
  );

  return (
    <>
      {/* Screen view */}
      <DashboardLayout>
        <div className="space-y-5 print:hidden">
          <div className="flex items-center justify-between flex-wrap gap-3">
            <div>
              <h1 className="text-2xl font-bold text-gray-900">{t('detailTitle')}</h1>
              <p className="text-sm text-gray-500">#{cert.certificateNumber}</p>
            </div>
            <button onClick={() => window.print()}
              className="flex items-center gap-2 bg-[#1B4F72] text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-[#154066]">
              <Printer size={16} /> {t('printBtn')}
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
              <h2 className="font-semibold text-gray-900 mb-4">{t('certInfo')}</h2>
              {[
                { label: t('colCertNo'),  value: cert.certificateNumber },
                { label: t('colType'),         value: TYPE_LABEL[cert.templateType] || cert.templateType },
                { label: t('colIssueDate'),value: cert.issueDate },
                { label: t('colIssuedBy'), value: cert.issuedByName },
              ].map(r => (
                <div key={r.label} className="flex justify-between py-2 border-b border-gray-50 text-sm last:border-0">
                  <span className="text-gray-500">{r.label}</span>
                  <span className="font-medium text-gray-900">{r.value}</span>
                </div>
              ))}
            </div>
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
              <h2 className="font-semibold text-gray-900 mb-4">{t('studentInfo')}</h2>
              {[
                { label: t('colName'),        value: cert.studentNameBn || cert.studentName },
                { label: t('colClass'),     value: cert.className },
                { label: t('colAcademicYear'),value: cert.academicYear },
              ].map(r => (
                <div key={r.label} className="flex justify-between py-2 border-b border-gray-50 text-sm last:border-0">
                  <span className="text-gray-500">{r.label}</span>
                  <span className="font-medium text-gray-900">{r.value}</span>
                </div>
              ))}
            </div>
          </div>

          {tmpl && Object.keys(cert.data).length > 0 && (
            <div className="bg-white rounded-xl shadow-sm border border-gray-100 p-5">
              <h2 className="font-semibold text-gray-900 mb-4">{t('certDataTitle')}</h2>
              <div className="grid grid-cols-2 gap-4">
                {tmpl.fields.filter(f => f.type !== 'signature').map(f => (
                  <div key={f.key}>
                    <p className="text-xs text-gray-400">{f.labelBn}</p>
                    <p className="text-sm font-medium text-gray-900 mt-0.5">{cert.data[f.key] || '—'}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
          {cert.remarks && (
            <div className="bg-gray-50 rounded-xl p-4 text-sm text-gray-700">
              <span className="font-medium">{t('remarksLabel')}</span> {cert.remarks}
            </div>
          )}
        </div>
      </DashboardLayout>

      {/* Print View — Blueprint M09: বাংলা Font, Logo+নাম+Address */}
      <div className="hidden print:block">
        <style>{`
          @import url('https://fonts.googleapis.com/css2?family=Noto+Sans+Bengali:wght@400;600;700&display=swap');
          * { font-family: 'Noto Sans Bengali', 'SolaimanLipi', sans-serif !important; box-sizing: border-box; }
          @page { size: A4; margin: 15mm; }
          body { margin: 0; padding: 0; }
          .cert-wrap { border: 4px double #1B4F72; padding: 24px; min-height: 250mm; position: relative; }
          .cert-header { text-align: center; border-bottom: 2px solid #1B4F72; padding-bottom: 14px; margin-bottom: 20px; }
          .cert-title { font-size: 20px; font-weight: 700; color: #1B4F72; margin: 0 0 4px; }
          .cert-address { font-size: 12px; color: #555; margin: 0 0 10px; }
          .cert-type { font-size: 18px; font-weight: 600; color: #1A1A2E; margin: 0 0 4px; }
          .cert-number { font-size: 11px; color: #777; margin: 0; }
          .cert-body { font-size: 13px; line-height: 2.2; }
          .field-row { display: flex; margin-bottom: 6px; }
          .field-label { min-width: 42%; font-weight: 600; padding-right: 8px; }
          .field-value { flex: 1; border-bottom: 1px dotted #999; }
          .cert-footer { position: absolute; bottom: 24px; left: 24px; right: 24px; border-top: 1px solid #ccc; padding-top: 12px; display: flex; justify-content: space-between; align-items: flex-end; }
          .signature-block { text-align: center; }
          .signature-line { width: 130px; border-top: 1px solid #333; margin: 0 auto 4px; }
          .signature-label { font-size: 12px; color: #333; }
          .print-info { font-size: 10px; color: #aaa; text-align: right; }
        `}</style>
        <div className="cert-wrap">
          <div className="cert-header">
            <p className="cert-title">{madrasaName}</p>
            <p className="cert-address">{t('madrasaAddressPlaceholder')}</p>
            <p className="cert-type">{TYPE_LABEL[cert.templateType] || t('certGeneric')}</p>
            <p className="cert-number">{t('colCertNo')}: {cert.certificateNumber}</p>
          </div>
          <div className="cert-body">
            {tmpl?.fields.filter(f => f.type !== 'signature').map(f => (
              <div key={f.key} className="field-row">
                <span className="field-label">{f.labelBn}:</span>
                <span className="field-value">{cert.data[f.key] || ''}</span>
              </div>
            ))}
            <div className="field-row">
              <span className="field-label">{t('colIssueDate')}:</span>
              <span className="field-value">{cert.issueDate}</span>
            </div>
          </div>
          <div className="cert-footer">
            <div className="signature-block">
              <div className="signature-line" />
              <p className="signature-label">{t('principalSignature')}</p>
            </div>
            <div className="print-info">
              <p>{t('printedOn', { date: new Date().toLocaleDateString('bn-BD') })}</p>
              <p>{t('colIssuedBy')}: {cert.issuedByName}</p>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
