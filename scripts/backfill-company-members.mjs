/**
 * Smart Accounting — Safe Membership & Email Verification Audit Script
 *
 * Uses Firebase Admin SDK with Application Default Credentials (NO service account keys in code).
 * DRY-RUN BY DEFAULT — pass --apply to actually write missing memberIds / members subcollection docs.
 *
 * Usage:
 *   # Dry-run audit (safe, read-only):
 *   node scripts/backfill-company-members.mjs --project <PROJECT_ID> [--database <DATABASE_ID>]
 *
 *   # Apply changes after reviewing dry-run output:
 *   node scripts/backfill-company-members.mjs --project <PROJECT_ID> [--database <DATABASE_ID>] --apply
 */

import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const args = process.argv.slice(2);
const readArg = (name) => {
  const idx = args.indexOf(name);
  return idx >= 0 ? args[idx + 1] : '';
};

const projectId = (readArg('--project') || process.env.FIREBASE_PROJECT_ID || '').trim();
const databaseId = (readArg('--database') || process.env.FIREBASE_DATABASE_ID || '').trim();
const shouldApply = args.includes('--apply');

if (!projectId) {
  console.error('Error: Please provide --project <PROJECT_ID> (e.g., apt-memento-485612-d6).');
  process.exit(1);
}

const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
const authAdmin = getAuth(app);
const db = databaseId && databaseId !== '(default)' ? getFirestore(app, databaseId) : getFirestore(app);

async function run() {
  console.log(`\nProject:  ${projectId}`);
  console.log(`Database: ${databaseId || '(default)'}`);
  console.log(`Mode:     ${shouldApply ? 'APPLY (WRITING CHANGES)' : 'DRY-RUN (READ-ONLY)'}\n`);

  // 1. Audit email verification status across all Auth users
  const emailByUid = new Map();
  const unverifiedUsers = [];
  let pageToken = undefined;
  do {
    const page = await authAdmin.listUsers(1000, pageToken);
    for (const u of page.users) {
      emailByUid.set(u.uid, u.email || '');
      if (!u.emailVerified) {
        unverifiedUsers.push({ uid: u.uid, email: u.email || '(no email)' });
      }
    }
    pageToken = page.pageToken;
  } while (pageToken);

  console.log(`Auth users scanned: ${emailByUid.size}`);
  console.log(`Unverified emails:  ${unverifiedUsers.length}`);
  if (unverifiedUsers.length > 0) {
    console.log('  (DRAFT_firestore.rules requires email_verified == true for privileged access)');
    for (const u of unverifiedUsers.slice(0, 25)) {
      console.log(`  - ${u.email} (${u.uid})`);
    }
    if (unverifiedUsers.length > 25) {
      console.log(`  ... and ${unverifiedUsers.length - 25} more`);
    }
  }

  // 2. Backfill company memberIds + authoritative companies/{companyId}/members/{uid}
  const companiesSnap = await db.collection('companies').get();
  console.log(`\nCompanies scanned: ${companiesSnap.size}`);

  let updatedCompanyDocs = 0;
  let createdMemberDocs = 0;
  let skippedInvalidOwner = 0;
  const nowIso = new Date().toISOString();

  for (const companyDoc of companiesSnap.docs) {
    const data = companyDoc.data() || {};
    const ownerUid = typeof data.createdBy === 'string' ? data.createdBy.trim() : '';

    if (!ownerUid || ownerUid === 'system' || ownerUid === 'local-user') {
      skippedInvalidOwner++;
      console.warn(`  [SKIP] Company "${data.name || companyDoc.id}" (${companyDoc.id}) has non-UID createdBy: "${ownerUid}"`);
      continue;
    }

    const existingMemberIds = Array.isArray(data.memberIds) ? data.memberIds : [];
    if (!existingMemberIds.includes(ownerUid)) {
      updatedCompanyDocs++;
      const nextMemberIds = Array.from(new Set([...existingMemberIds, ownerUid]));
      console.log(`  [MEMBER_IDS] ${companyDoc.id} ("${data.name || ''}") -> add ${ownerUid}`);
      if (shouldApply) {
        await companyDoc.ref.update({ memberIds: nextMemberIds, updatedAt: nowIso });
      }
    }

    const memberRef = companyDoc.ref.collection('members').doc(ownerUid);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists) {
      createdMemberDocs++;
      const memberPayload = {
        uid: ownerUid,
        email: emailByUid.get(ownerUid) || '',
        role: 'company_admin',
        active: true,
        addedBy: 'backfill-script',
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      console.log(`  [MEMBER_DOC] ${companyDoc.id}/members/${ownerUid} (${memberPayload.email || 'no email'}) -> company_admin`);
      if (shouldApply) {
        await memberRef.set(memberPayload);
      }
    }
  }

  console.log('\nSummary:');
  console.log(`  Companies needing memberIds update:  ${updatedCompanyDocs}`);
  console.log(`  Missing owner member docs to create: ${createdMemberDocs}`);
  console.log(`  Skipped companies (non-UID owner):   ${skippedInvalidOwner}`);
  console.log(shouldApply ? '\nDone! Changes applied.\n' : '\nDry-run complete. Re-run with --apply to write changes.\n');
}

run().catch((err) => {
  console.error('Backfill script failed:', err?.message || err);
  process.exit(1);
});
