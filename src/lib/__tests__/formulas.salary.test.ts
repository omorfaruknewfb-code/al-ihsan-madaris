import { calculateNetSalary } from '../formulas';

describe('calculateNetSalary — Blueprint §৮.১ Salary Formula', () => {
  it('বেসিক বেতন ছাড়া কিছু না দিলে নেট = বেসিক বেতন', () => {
    const result = calculateNetSalary({ basicSalary: 30000 });
    expect(result.base).toBe(30000);
    expect(result.allowances).toBe(0);
    expect(result.absenceDeduction).toBe(0);
    expect(result.net).toBe(30000);
  });

  it('ভাতা যোগ হয় (bonus + house rent + other)', () => {
    const result = calculateNetSalary({
      basicSalary: 20000,
      bonus: 2000,
      houseRentAllowance: 3000,
      otherAllowance: 500,
    });
    expect(result.allowances).toBe(5500);
    expect(result.net).toBe(25500);
  });

  it('অগ্রিম কর্তন সরাসরি নেট থেকে বাদ যায়', () => {
    const result = calculateNetSalary({ basicSalary: 20000, advanceDeduction: 5000 });
    expect(result.net).toBe(15000);
  });

  it('CRITICAL: Approved Leave-এ কোনো কর্তন হয় না — শুধু unapprovedAbsenceDays ব্যবহার হয়', () => {
    // এই টেস্টটা Blueprint-এর সবচেয়ে গুরুত্বপূর্ণ নিয়ম যাচাই করে:
    // "Approved Leave-এর দিনে Salary কাটবে না — শুধু অননুমোদিত অনুপস্থিতিতে কাটবে"
    // calculateNetSalary ফাংশনে approved leave-এর কোনো প্যারামিটারই নেই —
    // তাই approved leave দিন যতই থাকুক, formula-তে তার কোনো প্রভাব থাকা উচিত না।
    const noAbsence = calculateNetSalary({ basicSalary: 30000, unapprovedAbsenceDays: 0 });
    expect(noAbsence.absenceDeduction).toBe(0);
    expect(noAbsence.net).toBe(30000);
  });

  it('অননুমোদিত অনুপস্থিতিতে দৈনিক হার অনুযায়ী কর্তন হয় (মূল বেতন / ৩০)', () => {
    const result = calculateNetSalary({ basicSalary: 30000, unapprovedAbsenceDays: 3 });
    expect(result.dailyRate).toBe(1000); // 30000 / 30
    expect(result.absenceDeduction).toBe(3000); // 1000 * 3
    expect(result.net).toBe(27000);
  });

  it('সব উপাদান একসাথে সঠিকভাবে যোগ-বিয়োগ হয়', () => {
    const result = calculateNetSalary({
      basicSalary: 30000,
      bonus: 1000,
      houseRentAllowance: 2000,
      otherAllowance: 0,
      advanceDeduction: 5000,
      unapprovedAbsenceDays: 2,
    });
    // base 30000 + allowances 3000 - advance 5000 - absence(2*1000=2000) = 26000
    expect(result.net).toBe(26000);
  });

  it('নেট বেতন কখনো ঋণাত্মক হবে না (Math.max(0, ...) guard)', () => {
    const result = calculateNetSalary({
      basicSalary: 10000,
      advanceDeduction: 50000, // বেতনের চেয়ে বেশি অগ্রিম কর্তন
    });
    expect(result.net).toBe(0);
    expect(result.net).toBeGreaterThanOrEqual(0);
  });

  it('undefined/অনুপস্থিত ঐচ্ছিক ফিল্ডগুলো 0 হিসেবে ধরে (Firestore থেকে missing field আসতে পারে)', () => {
    const result = calculateNetSalary({ basicSalary: 15000 });
    expect(result.net).toBe(15000);
    expect(Number.isNaN(result.net)).toBe(false);
  });
});
