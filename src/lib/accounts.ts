import { getDb } from './mongodb';

const targetRegions = (process.env.TARGET_REGIONS || 'Vietnam,United States').split(',').map((value) => value.trim());

export type LicenseAccount = {
  objectId: string;
  displayName: string;
  email: string;
  country: string;
  usageLocation: string;
  department: string;
  title: string;
  accountBlocked: boolean;
  hasLicense: boolean;
  licenses: string[];
  searchText?: string;
  rawFields: Record<string, string>;
  syncedAt: Date;
};

export async function ensureIndexes() {
  const db = await getDb();
  await db.collection<LicenseAccount>('accounts').createIndexes([
    { key: { email: 1 }, name: 'email_idx' },
    { key: { displayName: 1 }, name: 'display_name_idx' },
    { key: { country: 1 }, name: 'country_idx' }
  ]);
}

export async function searchAccounts(query: string, limit = 50) {
  const db = await getDb();
  const safeQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return db.collection<LicenseAccount>('accounts')
    .find({
      country: { $in: targetRegions.map((region) => new RegExp(`^${region.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) },
      $or: [
        { email: { $regex: safeQuery, $options: 'i' } },
        { displayName: { $regex: safeQuery, $options: 'i' } },
        { searchText: { $regex: safeQuery, $options: 'i' } }
      ]
    })
    .project({ _id: 0 })
    .limit(limit)
    .sort({ displayName: 1 })
    .toArray();
}

export async function getSyncStatus() {
  const db = await getDb();
  return db.collection('sync_logs').findOne({}, { sort: { attemptedAt: -1 }, projection: { _id: 0 } });
}

export async function getLastSuccessfulSync() {
  const db = await getDb();
  return db.collection('sync_logs').findOne(
    { status: 'SUCCESS', completedAt: { $type: 'date' } },
    { sort: { completedAt: -1 }, projection: { _id: 0, completedAt: 1, totalRecords: 1 } }
  );
}

export async function recordSyncFailure(error: unknown) {
  const db = await getDb();
  const message = error instanceof Error ? error.message : String(error);
  await db.collection('sync_logs').insertOne({
    attemptedAt: new Date(),
    status: /login|session|active users/i.test(message) ? 'LOGIN_REQUIRED' : 'FAILED',
    errorMessage: message.slice(0, 1000)
  });
}
