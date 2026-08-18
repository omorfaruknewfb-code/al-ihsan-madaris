// User Roles
export type UserRole = 
  | 'super_admin'
  | 'platform_admin'
  | 'madrasa_admin'
  | 'principal'
  | 'teacher'
  | 'accountant'
  | 'parent'
  | 'student'
  | 'donor'
  | 'hostel_manager'
  | 'library_manager'
  | 'auditor';

// Common Status
export type Status = 'active' | 'inactive' | 'deleted' | 'archived';

// Base Document Interface
export interface BaseDocument {
  id: string;
  madrasahId?: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string;
  updatedBy: string;
  status: Status;
}

// Platform Level Documents (no madrasahId)
export interface PlatformConfig extends BaseDocument {
  madrasahId?: never;
}

// User
export interface User extends BaseDocument {
  email: string;
  phoneNumber?: string;
  password: string;
  role: UserRole;
  name: string;
  profileImage?: string;
  madrasahId: string;
  permissions?: Record<string, boolean>;
  lastLoginAt?: Date;
}

// Madrasa
export interface Madrasa extends Omit<BaseDocument, 'status'> {
  madrasahId?: never;
  name: string;
  nameBangla: string;
  address: string;
  phoneNumber: string;
  email: string;
  logo?: string;
  signature?: string;
  eiin?: string;
  packageId: string;
  subscriptionExpiry: Date;
  status: 'pending_approval' | 'active' | 'suspended' | 'expired';
  websiteCMS?: boolean;
  customDomain?: string;
}

// Package
export interface Package extends BaseDocument {
  madrasahId?: never;
  name: string;
  nameBangla: string;
  price: number;
  currency: string;
  duration: number; // in months
  features: string[];
  studentLimit: number;
  teacherLimit: number;
  websiteCMS: boolean;
  customReports: number;
}

// Student
export interface Student extends BaseDocument {
  studentId: string; // STU-{YEAR}-{serial}
  name: string;
  nameBangla: string;
  fatherName: string;
  fatherNameBangla: string;
  motherName: string;
  dateOfBirth: Date;
  gender: 'male' | 'female';
  bloodGroup?: string;
  photo?: string;
  address: string;
  phoneNumber?: string;
  guardianPhone: string;
  classId: string;
  sectionId: string;
  shiftId?: string;
  rollNo: string;
  admissionDate: Date;
  financialStatus: 'regular' | 'poor' | 'orphan';
  akhlaqRating?: number; // 1-5
  isOrphan: boolean;
}

// Attendance
export interface Attendance extends BaseDocument {
  date: string; // YYYY-MM-DD
  classId: string;
  sectionId: string;
  attendanceMap: Record<string, 'present' | 'absent' | 'sick' | 'leave'>;
}

// Hostel Attendance (T41)
export interface HostelAttendance extends BaseDocument {
  date: string; // YYYY-MM-DD
  studentId: string;
  mealBreakfast: boolean;
  mealLunch: boolean;
  mealDinner: boolean;
  presenceStatus: 'present' | 'absent';
}

// Teacher
export interface Teacher extends BaseDocument {
  teacherId: string;
  name: string;
  nameBangla: string;
  phoneNumber: string;
  email?: string;
  nid?: string;
  designation: string;
  subjectIds: string[];
  classIds: string[];
  joinDate: Date;
  salary: number;
  status: 'active' | 'inactive';
}

// Teacher Gate Log (T47)
export interface TeacherGateLog extends BaseDocument {
  id: string; // GATE_{teacherId}_{timestamp}
  teacherId: string;
  type: 'entry' | 'exit';
  timestamp: Date;
  date: string; // YYYY-MM-DD
  status: 'active';
}

// Exam
export interface Exam extends BaseDocument {
  examId: string;
  name: string;
  nameBangla: string;
  type: 'midterm' | 'final' | 'monthly';
  academicYearId: string;
  classId: string;
  startDate: Date;
  endDate: Date;
  examStatus: 'upcoming' | 'ongoing' | 'completed';
}

// Exam Marks (T26)
export interface ExamMarks extends BaseDocument {
  examId: string;
  studentId: string;
  subjectId: string;
  marksObtained: number;
  totalMarks: number;
  marksStatus: 'draft' | 'approved' | 'archived';
}

// Student Result (T17)
export interface StudentResult extends BaseDocument {
  examId: string;
  studentId: string;
  grade: string;
  gradeBangla: string;
  totalMarks: number;
  obtainedMarks: number;
  percentage: number;
  resultStatus: 'published';
}

// Fee Transaction
export interface FeeTransaction extends BaseDocument {
  studentId: string;
  feeStructureId: string;
  amount: number;
  paidAmount: number;
  dueAmount: number;
  paymentDate: Date;
  paymentMethod: 'cash' | 'bkash' | 'nagad' | 'bank';
  receiptNumber: string;
  paymentStatus: 'paid' | 'partial' | 'unpaid';
}

// Settings
export interface Settings extends BaseDocument {
  madrasaName: string;
  madrasaNameBangla: string;
  address: string;
  logo?: string;
  signature?: string;
  eiin?: string;
  attendanceThreshold: number; // default 75
  libraryFineRate: number;
  generalBazaarCategories: string[];
}

// Loan (T32)
export interface Loan extends BaseDocument {
  teacherId?: string;
  studentId?: string;
  loanType: 'teacher_advance' | 'student_loan' | 'external_debt';
  principalAmount: number;
  paidAmount: number;
  remainingAmount: number;
  approvalThreshold: 'accountant' | 'principal' | 'admin';
  loanStatus: 'pending' | 'approved' | 'rejected' | 'paid';
  installmentAmount?: number;
  totalInstallments?: number;
  paidInstallments?: number;
}

// Audit Log
export interface AuditLog extends BaseDocument {
  madrasahId?: string;
  action: string;
  entityType: string;
  entityId: string;
  userId: string;
  userName: string;
  ipAddress: string;
  deviceInfo: string;
  timestamp: Date;
}
