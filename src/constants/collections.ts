// Firestore Collection Names — Blueprint: Hardcode নিষিদ্ধ
// সবসময় এই constants থেকে import করুন

export const COLLECTIONS = {
  // Platform Level (T01–T04, T44)
  PLATFORMS:            'platforms',
  PACKAGES:             'packages',
  MADRASAS:             'madrasas',
  PLATFORM_AUDIT_LOGS:  'platform_audit_logs',
  SUPPORT_TICKETS:      'support_tickets',

  // Madrasa Level (T05–T47)
  USERS:                      'users',
  SETTINGS:                   'settings',
  ACADEMIC_YEARS:             'academic_years',
  CLASSES:                    'classes',
  SECTIONS:                   'sections',
  SUBJECTS:                   'subjects',
  SHIFTS:                     'shifts',
  STUDENTS:                   'students',
  STUDENT_ACADEMIC_HISTORY:   'student_academic_history',
  // M04 — Transaction-safe STU-{YEAR}-{serial} counter (race-condition ফিক্স)
  // firestore.rules-এ ইতিমধ্যে rule আছে (match /student_id_counters/{counterId})
  STUDENT_ID_COUNTERS:        'student_id_counters',
  STUDENT_ATTENDANCE:         'student_attendance',
  STUDENT_FEES:               'student_fees',
  WAIVERS_AND_DISCOUNTS:      'waivers_and_discounts',
  STUDENT_RESULTS:            'student_results',
  STUDENT_DOCUMENTS:          'student_documents',
  TEACHERS:                   'teachers',
  TEACHER_ATTENDANCE:         'teacher_attendance',
  TEACHER_SALARY:             'teacher_salary',
  TEACHER_LEAVE:              'teacher_leave',
  STAFF:                      'staff',
  STAFF_TASKS:                'staff_tasks',
  EXAMS:                      'exams',
  EXAM_MARKS:                 'exam_marks',
  ACCOUNTS_INCOME:            'accounts_income',
  ACCOUNTS_EXPENSE:           'accounts_expense',
  CASH_CLOSINGS:              'cash_closings',
  DONORS:                     'donors',
  ORPHAN_SPONSORS:            'orphan_sponsors',
  LOANS:                      'loans',
  BOARDING_CATEGORIES:        'boarding_categories',
  HOSTEL_ROOMS:               'hostel_rooms',
  LIBRARY_BOOKS:              'library_books',
  LIBRARY_ISSUES:             'library_issues',
  NOTICES:                    'notices',
  AUDIT_LOGS:                 'audit_logs',
  FEE_STRUCTURES:             'fee_structures',
  HOSTEL_BAZAAR_EXPENSES:     'hostel_bazaar_expenses',
  HOSTEL_ATTENDANCE:          'hostel_attendance',
  PAYMENT_TRANSACTIONS:       'payment_transactions',
  NOTIFICATION_PREFERENCES:   'notification_preferences',
  GENERAL_DOCUMENTS:          'general_documents',
  CMS_PAGES:                  'cms_pages',
  TEACHER_GATE_LOG:           'teacher_gate_log',

  // Offline Sync (Blueprint v1.3 §8.9, §9)
  FAILED_SYNC_LOG:            'failed_sync_log',
  SYNC_CONFLICTS:             'sync_conflicts',

  // M02 — Firebase Cost Monitor (Scheduled Function snapshot — never live API call per page-visit)
  COST_SNAPSHOTS:             'cost_snapshots',

  // M09 — Certificate & Documents
  CERTIFICATE_TEMPLATES:  'certificate_templates',
  ISSUED_CERTIFICATES:    'issued_certificates',
  CERTIFICATE_COUNTERS:   'certificate_counters',

  // M10 — Promotion
  PROMOTION_RECORDS: 'promotion_records',
} as const;

// Certificate default types (Admin can add custom)
export const DEFAULT_CERT_TYPES = [
  { type: 'tc',          labelBn: 'স্থানান্তর সনদ (TC)',  labelEn: 'Transfer Certificate' },
  { type: 'testimonial', labelBn: 'প্রশংসাপত্র',           labelEn: 'Testimonial' },
  { type: 'character',   labelBn: 'চারিত্রিক সনদ',         labelEn: 'Character Certificate' },
] as const;

// Fareegeen status options (Blueprint M10)
export const FAREEGEEN_STATUS_OPTIONS = [
  { value: 'higher_education', labelBn: 'উচ্চশিক্ষা' },
  { value: 'job',              labelBn: 'চাকরি' },
  { value: 'business',         labelBn: 'ব্যবসা' },
  { value: 'teaching',         labelBn: 'শিক্ষকতা' },
  { value: 'unemployed',       labelBn: 'বেকার' },
  { value: 'unknown',          labelBn: 'অজানা' },
] as const;
