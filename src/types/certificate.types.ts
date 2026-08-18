// M09 — Certificate & Documents Types
// Blueprint v1.0 M09

import { Timestamp } from 'firebase/firestore';

export type CertificateType   = 'tc' | 'testimonial' | 'character' | 'custom';
export type CertificateStatus = 'active' | 'inactive' | 'deleted' | 'archived';

export interface CertificateField {
  key:          string;
  labelBn:      string;
  labelEn:      string;
  type:         'text' | 'date' | 'number' | 'signature';
  required:     boolean;
  defaultValue?: string;
}

export interface TemplateDesign {
  logoPosition:   'top-center' | 'top-left' | 'top-right';
  showBorder:     boolean;
  borderColor:    string;
  signatureLabel: string;
  headerText?:    string;
  footerText?:    string;
}

export interface CertificateTemplate {
  id:          string;
  madrasahId:  string;
  type:        CertificateType;
  typeName:    string;
  typeNameBn:  string;
  isDefault:   boolean;
  fields:      CertificateField[];
  design:      TemplateDesign;
  status:      CertificateStatus;
  createdAt:   Timestamp;
  updatedAt:   Timestamp;
  createdBy:   string;
  updatedBy:   string;
}

export interface IssuedCertificate {
  id:                string;
  madrasahId:        string;
  templateId:        string;
  templateType:      CertificateType;
  certificateNumber: string;
  studentId:         string;
  studentName:       string;
  studentNameBn:     string;
  className:         string;
  academicYear:      string;
  data:              Record<string, string>;
  issuedBy:          string;
  issuedByName:      string;
  issuedByRole:      'madrasa_admin' | 'principal';
  issueDate:         string;
  remarks?:          string;
  status:            CertificateStatus;
  createdAt:         Timestamp;
  updatedAt:         Timestamp;
  createdBy:         string;
  updatedBy:         string;
}
