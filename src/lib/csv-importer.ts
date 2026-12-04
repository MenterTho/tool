import fs from 'node:fs/promises';
import path from 'node:path';
import { parse } from 'csv-parse/sync';
import { getDb } from './mongodb';
import { ensureIndexes, LicenseAccount } from './accounts';

const targetRegions = (process.env.TARGET_REGIONS || 'Vietnam,United States').split(',').map((value) => value.trim().toLowerCase()).filter(Boolean);

export async function importCsvFiles(files: string[]) {
  const rows = (await Promise.all(files.map(async (file) => {
    const csv = await fs.readFile(path.resolve(file), 'utf8');
    return parse(csv, { columns: true, skip_empty_lines: true, bom: true, relax_column_count: true }) as Record<string, string>[];
  }))).flat();
  const now = new Date();
  const accounts: LicenseAccount[] = rows
    .filter((row) => row['User principal name']?.trim())
    .filter((row) => targetRegions.includes(row.CountryOrRegion?.trim().toLowerCase() || ''))
    .map((row) => {
      const licenses = (row.Licenses || '')
        .split('+')
        .map((value) => value.trim())
        .filter((value) => value && !/^unlicensed$/i.test(value));
      const searchText = Object.values(row).join(' ').toLowerCase();
      return {
        objectId: row['Object Id']?.trim() || row['User principal name'].trim().toLowerCase(),
        displayName: row['Display name']?.trim() || '',
        email: row['User principal name'].trim().toLowerCase(),
        country: row.CountryOrRegion?.trim() || '',
        usageLocation: row['Usage location']?.trim() || '',
        department: row.Department?.trim() || '',
        title: row.Title?.trim() || '',
        accountBlocked: row['Block credential']?.trim().toLowerCase() === 'true',
        hasLicense: licenses.length > 0,
        licenses,
        searchText,
        rawFields: { ...row },
        syncedAt: now
      };
    });

  if (accounts.length === 0) throw new Error(`No accounts found for regions: ${targetRegions.join(', ')}; existing data was not changed.`);
  if (accounts.length > 10_000) {
    throw new Error(`Unsafe export: ${accounts.length} accounts found; existing data was not changed.`);
  }

  const db = await getDb();
  const staging = `accounts_staging_${Date.now()}`;
  await db.collection<LicenseAccount>(staging).insertMany(accounts, { ordered: false });
  await db.collection<LicenseAccount>(staging).createIndexes([
    { key: { email: 1 }, name: 'email_idx' },
    { key: { displayName: 1 }, name: 'display_name_idx' },
    { key: { country: 1 }, name: 'country_idx' }
  ]);
  await db.collection(staging).rename('accounts', { dropTarget: true });
  await db.collection('sync_logs').insertOne({ attemptedAt: now, completedAt: now, status: 'SUCCESS', totalRecords: accounts.length, licensedRecords: accounts.filter((account) => account.hasLicense).length, sourceFile: files.map((file) => path.basename(file)).join(', ') });
  await ensureIndexes();
  return { totalRecords: accounts.length };
}

export async function importCsvFile(file: string) {
  return importCsvFiles([file]);
}
