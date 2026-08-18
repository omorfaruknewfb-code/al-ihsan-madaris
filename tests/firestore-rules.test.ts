/**
 * @jest-environment node
 *
 * Firestore Security Rules — Cross-tenant Isolation Test
 * Blueprint v1.0 মূলনীতি: "একটি request-এ madrasahId কঠোরভাবে যাচাই —
 * একটি মাদ্রাসা অন্যটির data দেখতে পারবে না"
 *
 * চালানোর আগে:
 *   npm install  (এই সেশনে devDependency যোগ করা হয়েছে: @firebase/rules-unit-testing)
 *   firebase emulators:start --only firestore   ← আলাদা টার্মিনালে চালু রাখুন
 * তারপর:
 *   npx jest tests/firestore-rules.test.ts
 *
 * ⚠️ এই sandbox-এ storage.googleapis.com network-ব্লকড থাকায় Firestore Emulator
 * jar download করা যায়নি, তাই এই script এখানে চালিয়ে verify করা সম্ভব হয়নি।
 * TypeScript দিয়ে syntax/API-usage যাচাই করা হয়েছে (একটা real API-misuse bug
 * এভাবেই ধরা পড়েছিল ও ঠিক করা হয়েছে), কিন্তু আপনার লোকাল মেশিনে/CI-তে একবার
 * আসলে চালিয়ে দেখে নেওয়া জরুরি deploy করার আগে।
 */

import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  RulesTestEnvironment,
  RulesTestContext,
} from '@firebase/rules-unit-testing';
import { readFileSync } from 'fs';
import { doc, getDoc, setDoc, updateDoc, deleteDoc } from 'firebase/firestore';

const MADRASA_A = 'madrasa_a_test';
const MADRASA_B = 'madrasa_b_test';

let testEnv: RulesTestEnvironment;

beforeAll(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: 'al-ihsan-rules-test',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host: 'localhost',
      port: 8080,
    },
  });
});

afterAll(async () => {
  await testEnv?.cleanup();
});

afterEach(async () => {
  await testEnv.clearFirestore();
});

// সাহায্যকারী: নির্দিষ্ট role/madrasahId সহ authenticated context তৈরি
function asUser(uid: string, role: string, madrasahId: string) {
  return testEnv.authenticatedContext(uid, { role, madrasahId }).firestore();
}

// সাহায্যকারী: rules bypass করে seed data লেখা (setup-এর জন্য, test subject নয়)
async function seed(fn: (context: RulesTestContext) => Promise<void>) {
  await testEnv.withSecurityRulesDisabled(fn);
}

describe('Cross-tenant Isolation — Students (T12)', () => {
  test('মাদ্রাসা A-এর Admin নিজের ছাত্র তৈরি করতে পারবেন', async () => {
    const db = asUser('admin_a', 'madrasa_admin', MADRASA_A);
    await assertSucceeds(
      setDoc(doc(db, 'students', 'stu_a_1'), {
        madrasahId: MADRASA_A, name: 'Test Student A', status: 'active',
      })
    );
  });

  test('মাদ্রাসা B-এর Admin মাদ্রাসা A-এর ছাত্র পড়তে পারবেন না', async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'students', 'stu_a_1'), {
        madrasahId: MADRASA_A, name: 'Test Student A', status: 'active',
      });
    });

    const dbB = asUser('admin_b', 'madrasa_admin', MADRASA_B);
    await assertFails(getDoc(doc(dbB, 'students', 'stu_a_1')));
  });

  test('মাদ্রাসা B-এর Admin মাদ্রাসা A-এর জন্য ছাত্র তৈরি করতে পারবেন না (madrasahId spoofing)', async () => {
    const dbB = asUser('admin_b', 'madrasa_admin', MADRASA_B);
    await assertFails(
      setDoc(doc(dbB, 'students', 'stu_spoof'), {
        madrasahId: MADRASA_A, // ⚠️ নিজের madrasahId নয়, A-এর জন্য spoof করার চেষ্টা
        name: 'Spoofed Student', status: 'active',
      })
    );
  });
});

describe('Cross-tenant Isolation — এই সেশনে নতুন Counter Collections', () => {
  test('মাদ্রাসা A-এর certificate_counters মাদ্রাসা B পড়তে পারবেন না', async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'certificate_counters', `${MADRASA_A}_tc_2026`), {
        madrasahId: MADRASA_A, count: 5,
      });
    });

    const dbB = asUser('admin_b', 'madrasa_admin', MADRASA_B);
    await assertFails(getDoc(doc(dbB, 'certificate_counters', `${MADRASA_A}_tc_2026`)));
  });

  test('student_id_counters — শুধু madrasa_admin/principal create/update করতে পারবেন, Teacher নয়', async () => {
    const dbTeacher = asUser('teacher_a', 'teacher', MADRASA_A);
    await assertFails(
      setDoc(doc(dbTeacher, 'student_id_counters', `${MADRASA_A}_2026`), {
        madrasahId: MADRASA_A, count: 1,
      })
    );
  });
});

describe('Teacher Gate Log — Edit/Delete সম্পূর্ণ নিষিদ্ধ (T47, এই সেশনে server-side duplicate guard যোগ হয়েছে)', () => {
  test('Super Admin-ও teacher_gate_log Edit করতে পারবেন না', async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'teacher_gate_log', 'GATE_t1_123'), {
        madrasahId: MADRASA_A, teacherId: 't1', type: 'entry', status: 'active',
      });
    });

    const dbSuper = asUser('super1', 'super_admin', MADRASA_A);
    await assertFails(
      updateDoc(doc(dbSuper, 'teacher_gate_log', 'GATE_t1_123'), { type: 'exit' })
    );
  });

  test('teacher_gate_status — কেউ delete করতে পারবেন না', async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'teacher_gate_status', 't1'), {
        teacherId: 't1', madrasahId: MADRASA_A, lastType: 'entry',
      });
    });

    const dbAdmin = asUser('admin_a', 'madrasa_admin', MADRASA_A);
    await assertFails(deleteDoc(doc(dbAdmin, 'teacher_gate_status', 't1')));
  });
});

describe('Audit Log — Delete চিরকাল নিষিদ্ধ (R11 HARD CONSTRAINT)', () => {
  test('Super Admin-ও audit_logs delete করতে পারবেন না', async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'audit_logs', 'log1'), {
        madrasahId: MADRASA_A, action: 'test', status: 'active',
      });
    });

    const dbSuper = asUser('super1', 'super_admin', MADRASA_A);
    await assertFails(deleteDoc(doc(dbSuper, 'audit_logs', 'log1')));
  });
});

describe('R12 — Permission Self-modification নিষিদ্ধ', () => {
  test('একজন madrasa_admin নিজের role নিজে বদলাতে পারবেন না', async () => {
    await seed(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', 'admin_a'), {
        madrasahId: MADRASA_A, role: 'madrasa_admin', status: 'active',
      });
    });

    const dbAdmin = asUser('admin_a', 'madrasa_admin', MADRASA_A);
    await assertFails(
      updateDoc(doc(dbAdmin, 'users', 'admin_a'), { role: 'super_admin' })
    );
  });
});
