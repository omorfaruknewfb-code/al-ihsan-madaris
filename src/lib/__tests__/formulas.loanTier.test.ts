import { getLoanApprovalTier, canApproveLoanTier } from '../formulas';

describe('getLoanApprovalTier — Blueprint M16 পরিমাণভিত্তিক Tier', () => {
  it('৫,০০০ পর্যন্ত (ইনক্লুসিভ) accountant tier', () => {
    expect(getLoanApprovalTier(1)).toBe('accountant');
    expect(getLoanApprovalTier(5000)).toBe('accountant'); // সীমান্ত মান — inclusive
  });

  it('৫,০০১ থেকে ৫০,০০০ পর্যন্ত (ইনক্লুসিভ) principal tier', () => {
    expect(getLoanApprovalTier(5001)).toBe('principal'); // সীমান্তের ঠিক পরের মান
    expect(getLoanApprovalTier(25000)).toBe('principal');
    expect(getLoanApprovalTier(50000)).toBe('principal'); // উপরের সীমান্ত — inclusive
  });

  it('৫০,০০১+ madrasa admin tier', () => {
    expect(getLoanApprovalTier(50001)).toBe('admin'); // সীমান্তের ঠিক পরের মান
    expect(getLoanApprovalTier(1000000)).toBe('admin');
  });

  it('০ বা ঋণাত্মক amount edge case — এখনো accountant tier-এর নিচে পড়ে (ইনপুট validation আলাদা স্তরে হওয়া উচিত)', () => {
    expect(getLoanApprovalTier(0)).toBe('accountant');
  });
});

describe('canApproveLoanTier — কে কোন Tier Approve করতে পারবেন', () => {
  it('madrasa_admin সব Tier approve করতে পারবেন', () => {
    expect(canApproveLoanTier('madrasa_admin', 'accountant')).toBe(true);
    expect(canApproveLoanTier('madrasa_admin', 'principal')).toBe(true);
    expect(canApproveLoanTier('madrasa_admin', 'admin')).toBe(true);
  });

  it('principal শুধু principal ও accountant tier approve করতে পারবেন, admin tier না (CRITICAL — privilege escalation guard)', () => {
    expect(canApproveLoanTier('principal', 'accountant')).toBe(true);
    expect(canApproveLoanTier('principal', 'principal')).toBe(true);
    expect(canApproveLoanTier('principal', 'admin')).toBe(false);
  });

  it('accountant শুধু accountant tier approve করতে পারবেন — উচ্চতর কোনো tier না (CRITICAL — সবচেয়ে গুরুত্বপূর্ণ financial guard)', () => {
    expect(canApproveLoanTier('accountant', 'accountant')).toBe(true);
    expect(canApproveLoanTier('accountant', 'principal')).toBe(false);
    expect(canApproveLoanTier('accountant', 'admin')).toBe(false);
  });

  it('অন্য কোনো role (teacher, parent, ইত্যাদি) কোনো tier-ই approve করতে পারবেন না', () => {
    expect(canApproveLoanTier('teacher', 'accountant')).toBe(false);
    expect(canApproveLoanTier('parent', 'accountant')).toBe(false);
    expect(canApproveLoanTier('auditor', 'accountant')).toBe(false); // Auditor সম্পূর্ণ Read-Only (R12)
  });
});
