/**
 * Smart Accounting — Firestore Security Rules Emulator Test Suite
 *
 * Tests DRAFT_firestore.rules against authorized workflows and all 12
 * adversarial "Dirty Dozen" attack scenarios from security_spec.md.
 *
 * HOW TO RUN LOCALLY (requires Java 11+ and Firebase CLI):
 *   1. npm install -D @firebase/rules-unit-testing firebase vitest
 *   2. npx firebase emulators:exec --only firestore "npx vitest run firestore.rules.test.ts"
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';

const PROJECT_ID = 'smart-accounting-rules-test';
const SUPER_ADMIN_UID = 'uid-super-admin';
const SUPER_ADMIN_EMAIL = 'patelmunaf90@gmail.com';
const ADMIN_A_UID = 'uid-admin-a';
const STAFF_A_UID = 'uid-staff-a';
const ADMIN_B_UID = 'uid-admin-b';
const SUSPENDED_UID = 'uid-suspended';
const SPOOF_EMAIL_UID = 'uid-spoof-email';

let testEnv: RulesTestEnvironment;

const nowIso = () => '2026-12-20T00:00:00.000Z';

async function seedBaselineData() {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();

    // Users
    await setDoc(doc(db, 'users', SUPER_ADMIN_UID), {
      uid: SUPER_ADMIN_UID,
      email: SUPER_ADMIN_EMAIL,
      displayName: 'Root Super Admin',
      role: 'super_admin',
      suspended: false,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'users', ADMIN_A_UID), {
      uid: ADMIN_A_UID,
      email: 'admin-a@example.com',
      displayName: 'Company A Admin',
      role: 'admin',
      suspended: false,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'users', STAFF_A_UID), {
      uid: STAFF_A_UID,
      email: 'staff-a@example.com',
      displayName: 'Company A Staff',
      role: 'staff',
      suspended: false,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'users', ADMIN_B_UID), {
      uid: ADMIN_B_UID,
      email: 'admin-b@example.com',
      displayName: 'Company B Admin',
      role: 'admin',
      suspended: false,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'users', SUSPENDED_UID), {
      uid: SUSPENDED_UID,
      email: 'suspended@example.com',
      displayName: 'Suspended User',
      role: 'admin',
      suspended: true,
      createdAt: nowIso(),
    });

    // Companies + Authoritative Membership Subcollections
    await setDoc(doc(db, 'companies', 'companyA'), {
      name: 'Alpha Traders Pvt Ltd',
      createdBy: ADMIN_A_UID,
      memberIds: [ADMIN_A_UID, STAFF_A_UID, SUSPENDED_UID],
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'companies', 'companyA', 'members', ADMIN_A_UID), {
      uid: ADMIN_A_UID,
      email: 'admin-a@example.com',
      role: 'company_admin',
      active: true,
      addedBy: SUPER_ADMIN_UID,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'companies', 'companyA', 'members', STAFF_A_UID), {
      uid: STAFF_A_UID,
      email: 'staff-a@example.com',
      role: 'staff',
      active: true,
      addedBy: ADMIN_A_UID,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'companies', 'companyA', 'members', SUSPENDED_UID), {
      uid: SUSPENDED_UID,
      email: 'suspended@example.com',
      role: 'staff',
      active: true,
      addedBy: ADMIN_A_UID,
      createdAt: nowIso(),
    });

    await setDoc(doc(db, 'companies', 'companyB'), {
      name: 'Beta Enterprises',
      createdBy: ADMIN_B_UID,
      memberIds: [ADMIN_B_UID],
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'companies', 'companyB', 'members', ADMIN_B_UID), {
      uid: ADMIN_B_UID,
      email: 'admin-b@example.com',
      role: 'company_admin',
      active: true,
      addedBy: SUPER_ADMIN_UID,
      createdAt: nowIso(),
    });

    // Activation key
    await setDoc(doc(db, 'activation_keys', 'key1'), {
      activationKey: 'SA-TEST-1234',
      email: 'invitee@example.com',
      displayName: 'Invitee',
      role: 'staff',
      status: 'pending',
      createdBy: SUPER_ADMIN_UID,
      createdAt: nowIso(),
    });

    // Ledgers, Products, Vouchers
    await setDoc(doc(db, 'ledgers', 'l_companyA'), {
      name: 'Cash Account',
      group: 'Cash-in-Hand',
      openingBalance: 1000,
      currentBalance: 1000,
      companyId: 'companyA',
      createdBy: ADMIN_A_UID,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'vouchers', 'v_companyA'), {
      type: 'Sales',
      mode: 'Invoice',
      date: '2026-12-20',
      voucherNumber: 'INV-001',
      ledgerId: 'l_companyA',
      totalAmount: 1180,
      companyId: 'companyA',
      createdBy: ADMIN_A_UID,
      createdAt: nowIso(),
    });
    await setDoc(doc(db, 'vouchers', 'v_companyB'), {
      type: 'Sales',
      mode: 'Invoice',
      date: '2026-12-20',
      voucherNumber: 'INV-B01',
      ledgerId: 'l_companyB',
      totalAmount: 500,
      companyId: 'companyB',
      createdBy: ADMIN_B_UID,
      createdAt: nowIso(),
    });

    // Payroll PII
    await setDoc(doc(db, 'employees', 'emp1'), {
      name: 'Ravi Patel',
      employeeId: 'EMP-001',
      basicPay: 45000,
      bankAccount: 'XXXX1234',
      companyId: 'companyA',
      createdBy: ADMIN_A_UID,
      createdAt: nowIso(),
    });

    // Audit Log
    await setDoc(doc(db, 'auditLogs', 'log1'), {
      companyId: 'companyA',
      entityType: 'Voucher',
      entityId: 'v_companyA',
      action: 'CREATE',
      userId: ADMIN_A_UID,
      userName: 'Company A Admin',
      timestamp: nowIso(),
      summary: 'Created INV-001',
      changes: [],
    });
  });
}

describe('Smart Accounting Firestore Security Rules (DRAFT_firestore.rules)', () => {
  beforeAll(async () => {
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        rules: readFileSync(resolve(process.cwd(), 'DRAFT_firestore.rules'), 'utf8'),
      },
    });
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await seedBaselineData();
  });

  afterAll(async () => {
    await testEnv.cleanup();
  });

  // -------------------------------------------------------------------------
  // AUTHORIZED WORKFLOWS
  // -------------------------------------------------------------------------
  describe('Authorized Access', () => {
    it('allows Super Admin full platform read/write except auditLog mutation', async () => {
      const db = testEnv
        .authenticatedContext(SUPER_ADMIN_UID, { email: SUPER_ADMIN_EMAIL, email_verified: true })
        .firestore();

      await assertSucceeds(getDocs(collection(db, 'users')));
      await assertSucceeds(getDocs(collection(db, 'activation_keys')));
      await assertSucceeds(getDoc(doc(db, 'vouchers', 'v_companyB')));
      await assertSucceeds(getDoc(doc(db, 'employees', 'emp1')));
      await assertSucceeds(getDoc(doc(db, 'auditLogs', 'log1')));
    });

    it('allows Company Admin to manage own company, payroll, vouchers, products, and read audit logs', async () => {
      const db = testEnv
        .authenticatedContext(ADMIN_A_UID, { email: 'admin-a@example.com', email_verified: true })
        .firestore();

      await assertSucceeds(
        getDocs(query(collection(db, 'companies'), where('memberIds', 'array-contains', ADMIN_A_UID)))
      );
      await assertSucceeds(getDoc(doc(db, 'employees', 'emp1')));
      await assertSucceeds(
        getDocs(query(collection(db, 'auditLogs'), where('companyId', '==', 'companyA')))
      );
      await assertSucceeds(
        setDoc(doc(db, 'products', 'p_barcode_1'), {
          name: 'USB Scanner',
          sku: 'SKU-USB-001',
          barcode: '8901234567890',
          barcodeType: 'EAN-13',
          additionalBarcodes: ['ALT-001', 'ALT-002'],
          unit: 'PCS',
          salesPrice: 1200,
          companyId: 'companyA',
          createdBy: ADMIN_A_UID,
          createdAt: nowIso(),
        })
      );
      await assertSucceeds(deleteDoc(doc(db, 'vouchers', 'v_companyA')));
    });

    it('allows Staff to read/create/update operational data & append EDIT audit logs', async () => {
      const db = testEnv
        .authenticatedContext(STAFF_A_UID, { email: 'staff-a@example.com', email_verified: true })
        .firestore();

      await assertSucceeds(
        getDocs(query(collection(db, 'vouchers'), where('companyId', '==', 'companyA')))
      );
      await assertSucceeds(
        setDoc(doc(db, 'vouchers', 'v_staff_1'), {
          type: 'Sales',
          mode: 'Invoice',
          date: '2026-12-20',
          voucherNumber: 'INV-002',
          ledgerId: 'l_companyA',
          totalAmount: 250,
          companyId: 'companyA',
          createdBy: STAFF_A_UID,
          createdAt: nowIso(),
        })
      );
      await assertSucceeds(
        setDoc(doc(db, 'auditLogs', 'log_staff_edit'), {
          companyId: 'companyA',
          entityType: 'Voucher',
          entityId: 'v_companyA',
          action: 'EDIT',
          userId: STAFF_A_UID,
          userName: 'Company A Staff',
          timestamp: nowIso(),
          summary: 'Edited INV-001',
          changes: [{ field: 'narration', label: 'Narration', oldValue: '', newValue: 'Updated' }],
          oldSnapshot: { narration: '' },
          newSnapshot: { narration: 'Updated' },
        })
      );
    });
  });

  // -------------------------------------------------------------------------
  // DIRTY DOZEN ADVERSARIAL TESTS (All MUST return PERMISSION_DENIED)
  // -------------------------------------------------------------------------
  describe('Unauthorized & Dirty Dozen Attacks', () => {
    it('1. Unauthenticated read on vouchers fails', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDoc(doc(db, 'vouchers', 'v_companyA')));
    });

    it('2. Unauthenticated list on activation_keys fails', async () => {
      const db = testEnv.unauthenticatedContext().firestore();
      await assertFails(getDocs(collection(db, 'activation_keys')));
    });

    it('3. Cross-company voucher read fails', async () => {
      const db = testEnv
        .authenticatedContext(STAFF_A_UID, { email: 'staff-a@example.com', email_verified: true })
        .firestore();
      await assertFails(getDoc(doc(db, 'vouchers', 'v_companyB')));
    });

    it('4. Cross-company product create with spoofed companyId fails', async () => {
      const db = testEnv
        .authenticatedContext(ADMIN_A_UID, { email: 'admin-a@example.com', email_verified: true })
        .firestore();
      await assertFails(
        setDoc(doc(db, 'products', 'p_spoof'), {
          name: 'Fake',
          companyId: 'companyB',
          createdBy: ADMIN_A_UID,
          createdAt: nowIso(),
        })
      );
    });

    it('5. Company hop on ledger update fails', async () => {
      const db = testEnv
        .authenticatedContext(ADMIN_A_UID, { email: 'admin-a@example.com', email_verified: true })
        .firestore();
      await assertFails(updateDoc(doc(db, 'ledgers', 'l_companyA'), { companyId: 'companyB' }));
    });

    it('6. Self role escalation in users/{uid} fails', async () => {
      const db = testEnv
        .authenticatedContext(STAFF_A_UID, { email: 'staff-a@example.com', email_verified: true })
        .firestore();
      await assertFails(updateDoc(doc(db, 'users', STAFF_A_UID), { role: 'super_admin' }));
    });

    it('7. Ghost/shadow field injection in users/{uid} fails', async () => {
      const db = testEnv
        .authenticatedContext(STAFF_A_UID, { email: 'staff-a@example.com', email_verified: true })
        .firestore();
      await assertFails(
        updateDoc(doc(db, 'users', STAFF_A_UID), {
          displayName: 'Me',
          suspended: false,
          isAdmin: true,
        })
      );
    });

    it('8. Unverified Super Admin email spoofing fails', async () => {
      const db = testEnv
        .authenticatedContext(SPOOF_EMAIL_UID, { email: SUPER_ADMIN_EMAIL, email_verified: false })
        .firestore();
      await assertFails(getDocs(collection(db, 'users')));
    });

    it('9. Suspended user access fails immediately', async () => {
      const db = testEnv
        .authenticatedContext(SUSPENDED_UID, { email: 'suspended@example.com', email_verified: true })
        .firestore();
      await assertFails(getDoc(doc(db, 'ledgers', 'l_companyA')));
    });

    it('10. Staff payroll PII read/create fails', async () => {
      const db = testEnv
        .authenticatedContext(STAFF_A_UID, { email: 'staff-a@example.com', email_verified: true })
        .firestore();
      await assertFails(getDoc(doc(db, 'employees', 'emp1')));
      await assertFails(
        setDoc(doc(db, 'payruns', 'pr1'), {
          month: '2026-12',
          records: [],
          companyId: 'companyA',
          createdBy: STAFF_A_UID,
          createdAt: nowIso(),
        })
      );
    });

    it('11. Audit log update/delete fails even for Super Admin', async () => {
      const db = testEnv
        .authenticatedContext(SUPER_ADMIN_UID, { email: SUPER_ADMIN_EMAIL, email_verified: true })
        .firestore();
      await assertFails(updateDoc(doc(db, 'auditLogs', 'log1'), { summary: 'Tampered' }));
      await assertFails(deleteDoc(doc(db, 'auditLogs', 'log1')));
    });

    it('12. Resource/ID poisoning fails (oversized doc ID and additionalBarcodes > 20)', async () => {
      const db = testEnv
        .authenticatedContext(ADMIN_A_UID, { email: 'admin-a@example.com', email_verified: true })
        .firestore();
      await assertFails(
        setDoc(doc(db, 'products', 'x'.repeat(200)), {
          name: 'Bad ID',
          companyId: 'companyA',
          createdBy: ADMIN_A_UID,
          createdAt: nowIso(),
        })
      );
      await assertFails(
        setDoc(doc(db, 'products', 'p_too_many_bc'), {
          name: 'Bad Barcodes',
          additionalBarcodes: Array.from({ length: 25 }, (_, i) => `BC-${i}`),
          companyId: 'companyA',
          createdBy: ADMIN_A_UID,
          createdAt: nowIso(),
        })
      );
    });

    it('13. Staff cannot delete vouchers or read audit logs or edit company settings', async () => {
      const db = testEnv
        .authenticatedContext(STAFF_A_UID, { email: 'staff-a@example.com', email_verified: true })
        .firestore();
      await assertFails(deleteDoc(doc(db, 'vouchers', 'v_companyA')));
      await assertFails(getDoc(doc(db, 'auditLogs', 'log1')));
      await assertFails(updateDoc(doc(db, 'companies', 'companyA'), { name: 'Hijacked' }));
    });
  });
});
