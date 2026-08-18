import { getPasswordStrength, isValidBangladeshiMobile } from '../formulas';

describe('getPasswordStrength — Blueprint Supplement v1.2 §৫.৩', () => {
  it('সব শর্ত পূরণ না হলে স্কোর ০', () => {
    expect(getPasswordStrength('abc')).toBe(0);
  });

  it('শুধু length>=8 হলে স্কোর ১', () => {
    expect(getPasswordStrength('abcdefgh')).toBe(1);
  });

  it('length + uppercase হলে স্কোর ২', () => {
    expect(getPasswordStrength('Abcdefgh')).toBe(2);
  });

  it('length + uppercase + number হলে স্কোর ৩', () => {
    expect(getPasswordStrength('Abcdefg1')).toBe(3);
  });

  it('সব শর্ত (length + uppercase + number + special char) পূরণ হলে স্কোর ৪ (সর্বোচ্চ)', () => {
    expect(getPasswordStrength('Abcdefg1!')).toBe(4);
  });

  it('খালি স্ট্রিং-এ স্কোর ০, crash করে না', () => {
    expect(getPasswordStrength('')).toBe(0);
  });
});

describe('isValidBangladeshiMobile — Blueprint Supplement v1.2 §২.৫', () => {
  it('বৈধ নম্বর গ্রহণ করে (01 দিয়ে শুরু, ৩য় সংখ্যা 3-9, মোট ১১ সংখ্যা)', () => {
    expect(isValidBangladeshiMobile('01712345678')).toBe(true);
    expect(isValidBangladeshiMobile('01912345678')).toBe(true);
  });

  it('১১ সংখ্যার কম/বেশি হলে বাতিল করে', () => {
    expect(isValidBangladeshiMobile('0171234567')).toBe(false); // ১০ সংখ্যা
    expect(isValidBangladeshiMobile('017123456789')).toBe(false); // ১২ সংখ্যা
  });

  it('01 দিয়ে শুরু না হলে বাতিল করে', () => {
    expect(isValidBangladeshiMobile('11712345678')).toBe(false);
  });

  it('৩য় সংখ্যা 0-2 হলে বাতিল করে (বাংলাদেশে বৈধ operator prefix না)', () => {
    expect(isValidBangladeshiMobile('01012345678')).toBe(false);
    expect(isValidBangladeshiMobile('01212345678')).toBe(false);
  });

  it('অক্ষর/স্পেস মিশ্রিত ইনপুট বাতিল করে', () => {
    expect(isValidBangladeshiMobile('017abcd5678')).toBe(false);
    expect(isValidBangladeshiMobile('017 123 45678')).toBe(false);
  });
});
