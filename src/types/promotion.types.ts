// M10 — Promotion & Fareegeen Types
// Blueprint v1.0 M10

import { Timestamp } from 'firebase/firestore';

export type PromotionStatus        = 'active' | 'inactive' | 'deleted' | 'archived';
export type PromotionStudentStatus = 'eligible' | 'ineligible' | 'promoted' | 'held_back' | 'fareegeen';
export type FareegeenStatus =
  | 'higher_education'
  | 'job'
  | 'business'
  | 'teaching'
  | 'unemployed'
  | 'unknown';

export interface PromotionRecord {
  id:                   string;
  madrasahId:           string;
  fromAcademicYearId:   string;
  fromAcademicYearName: string;
  toAcademicYearId:     string;
  toAcademicYearName:   string;
  promotedAt:           Timestamp;
  approvedBy:           string;
  approvedByName:       string;
  totalStudents:        number;
  promotedCount:        number;
  heldBackCount:        number;
  fareegeenCount:       number;
  status:               PromotionStatus;
  createdAt:            Timestamp;
  updatedAt:            Timestamp;
  createdBy:            string;
  updatedBy:            string;
}

export interface PromotionStudentRecord {
  studentId:        string;
  studentName:      string;
  studentNameBn:    string;
  studentIdCode:    string;
  fromClassId:      string;
  fromClassName:    string;
  fromSectionId?:   string;
  fromSectionName?: string;
  toClassId?:       string;
  toClassName?:     string;
  result?:          string;
  attendancePercent?: number;
  promotionStatus:  PromotionStudentStatus;
  isFareegeen:      boolean;
  fareegeenStatus?: FareegeenStatus;
  remarks?:         string;
}
