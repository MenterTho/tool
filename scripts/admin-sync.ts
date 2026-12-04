import dotenv from 'dotenv';
import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium, Page } from 'playwright';
import { importCsvFiles } from '../src/lib/csv-importer';
import { getLastSuccessfulSync, recordSyncFailure } from '../src/lib/accounts';

dotenv.config({ path: '.env.local' });

const ADMIN_USERS_URL = 'https://admin.cloud.microsoft/?#/users';
const profileDir = path.resolve(process.env.BOT_PROFILE_DIR || './bot-profile');
const downloadDir = path.resolve(process.env.BOT_DOWNLOAD_DIR || './downloads');
const browserPath = process.env.BOT_BROWSER_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const intervalMs = Number(process.env.SYNC_INTERVAL_MS || 3 * 60 * 60 * 1000);
const stepDelayMs = Number(process.env.BOT_STEP_DELAY_MS || 2_000);
const filterLoadDelayMs = Number(process.env.BOT_FILTER_LOAD_DELAY_MS || 12_000);
const exportSettleDelayMs = Number(process.env.BOT_EXPORT_SETTLE_DELAY_MS || 5_000);
const downloadTimeoutMs = Number(process.env.BOT_DOWNLOAD_TIMEOUT_MS || 60 * 60 * 1000);
const retryDelayMs = Number(process.env.BOT_RETRY_DELAY_MS || 60_000);
const targetRegions = (process.env.TARGET_REGIONS || 'Vietnam,United States').split(',').map((value) => value.trim()).filter(Boolean);
const watch = process.argv.includes('--watch');

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitForNextScheduledSync() {
  console.log(`[${new Date().toISOString()}] Checking the latest successful synchronization...`);
  const lastSync = await getLastSuccessfulSync();
  const completedAt = lastSync?.completedAt instanceof Date
    ? lastSync.completedAt.getTime()
    : lastSync?.completedAt
      ? new Date(String(lastSync.completedAt)).getTime()
      : NaN;

  if (!Number.isFinite(completedAt)) {
    console.log('No previous successful sync found; Chrome will open and sync now.');
    return;
  }

  const remainingMs = completedAt + intervalMs - Date.now();
  if (remainingMs <= 0) {
    console.log(`Latest sync: ${new Date(completedAt).toLocaleString('en-US')}; the 3-hour interval has elapsed.`);
    return;
  }

  console.log(`A successful sync was completed at ${new Date(completedAt).toLocaleString('en-US')}.`);
  console.log(`Skipping the startup run; the next sync will start in ${Math.ceil(remainingMs / 60_000)} minutes.`);
  await pause(remainingMs);
}

async function getAdminPage(context: Awaited<ReturnType<typeof chromium.launchPersistentContext>>) {
  const pages = context.pages();
  const adminPage = pages.find((candidate) => candidate.url().includes('admin.cloud.microsoft'));
  const page = adminPage || pages.find((candidate) => candidate.url() === 'about:blank') || await context.newPage();

  await page.bringToFront();

  // Chrome có thể tạo sẵn tab about:blank khi mở persistent context.
  // Đóng các tab trống dư thừa để tránh người dùng thấy nhầm tab này.
  await Promise.all(
    context.pages()
      .filter((candidate) => candidate !== page && candidate.url() === 'about:blank')
      .map((candidate) => candidate.close().catch(() => undefined))
  );

  return page;
}

async function waitUntilLoggedIn(page: Page) {
  await page.goto(ADMIN_USERS_URL, { waitUntil: 'domcontentloaded' });
  await pause(stepDelayMs);
  try {
    await page.getByRole('heading', { name: 'Active users' }).waitFor({ timeout: 10_000 });
  } catch {
    console.log('The session is not signed in or has expired. Please sign in through the bot Chrome window...');
    await page.getByRole('heading', { name: 'Active users' }).waitFor({ timeout: 10 * 60 * 1000 });
  }
  await pause(stepDelayMs);
}

async function waitForUserListLoaded(page: Page, extraWaitMs = 5_000) {
  await page.getByRole('heading', { name: 'Active users' }).waitFor({ timeout: 60_000 });
  // Admin Center phát thông báo này trong aria-live alert ẩn, vì vậy
  // không được chờ trạng thái visible của text.
  await page.locator('[role="alert"]', { hasText: 'User list loaded' }).first().waitFor({ state: 'attached', timeout: 120_000 });
  await page.getByRole('treegrid', { name: 'Active users' }).waitFor({ state: 'visible', timeout: 120_000 });
  await page.waitForTimeout(extraWaitMs);
}

async function ensureAdminSession(page: Page) {
  if (/login\.microsoftonline\.com/i.test(page.url())) {
    throw new Error('Microsoft 365 session expired; please login in the bot Chrome window.');
  }
  await page.getByRole('heading', { name: 'Active users' }).waitFor({ timeout: 30_000 });
}

async function hasRegionFilters(page: Page) {
  const filterText = await page.locator('[role="region"]').allTextContents();
  return targetRegions.every((region) => filterText.some((text) => new RegExp(`Location:\\s*${region}`, 'i').test(text)));
}

async function hasRegionFilter(page: Page, region: string) {
  return await page.getByRole('button', { name: new RegExp(`Location:\\s*${region}`, 'i') }).count() > 0;
}

async function clickLocationOption(page: Page, region: string) {
  const visibleMenu = page.locator('[role="menu"]:visible').last();
  const optionPattern = new RegExp(`^${region.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}$`, 'i');
  const roleOption = visibleMenu.locator('[role="menuitemcheckbox"], [role="menuitem"], [role="option"]').filter({ hasText: optionPattern }).last();
  if (await roleOption.count()) {
    await roleOption.click();
    return;
  }

  const textOption = page.getByText(optionPattern).last();
  await textOption.waitFor({ state: 'visible', timeout: 120_000 });
  await textOption.click();
}

async function selectRegionFilters(page: Page) {
  await ensureAdminSession(page);
  if (await hasRegionFilters(page)) return;

  const clearDomain = page.getByRole('button', { name: /Clear .*domain.*filter/i });
  if (await clearDomain.count()) await clearDomain.click();

  const commonlyUsed = page.getByRole('button', { name: 'Commonly used', exact: true });
  if (await commonlyUsed.getAttribute('aria-expanded') !== 'true') {
    await commonlyUsed.click();
    await pause(stepDelayMs);
  }

  // Preferred path: Commonly used -> Custom filters set -> regions.
  const customFilterSet = page.getByRole('menuitem', { name: 'Custom filters set', exact: true });
  if (await customFilterSet.count()) {
    await customFilterSet.hover();
    await pause(stepDelayMs);
    const customMenu = page.locator('[role="menu"]:visible').last();
    for (const region of targetRegions) {
      const regionOption = customMenu.getByText(new RegExp(`^${region}$`, 'i')).last();
      if (await regionOption.count()) await regionOption.click();
      await pause(stepDelayMs);
    }
  }

  // Fallback for tenants where the custom-filter submenu is not rendered.
  if (!(await hasRegionFilters(page))) {
    await ensureAdminSession(page);
    const location = page.getByRole('button', { name: 'Location', exact: true });
    if (await location.count()) {
      for (const region of targetRegions) {
        if (await page.getByRole('button', { name: new RegExp(`Location:\\s*${region}`, 'i') }).count()) continue;
        await location.click();
        await pause(stepDelayMs);
        await clickLocationOption(page, region);
        await pause(stepDelayMs);
      }
    }
  }

  await ensureAdminSession(page);
  for (const region of targetRegions) {
    await page.getByRole('button', { name: new RegExp(`Location:\\s*${region}`, 'i') }).waitFor({ timeout: 120_000 });
  }
  await waitForUserListLoaded(page, filterLoadDelayMs);
}

async function selectRegionFiltersSequentially(page: Page) {
  await ensureAdminSession(page);
  if (await hasRegionFilters(page)) return;

  const clearDomain = page.getByRole('button', { name: /Clear .*domain.*filter/i });
  if (await clearDomain.count()) await clearDomain.click();

  for (const region of targetRegions) {
    if (await hasRegionFilter(page, region)) continue;
    await ensureAdminSession(page);

    const commonlyUsed = page.getByRole('button', { name: 'Commonly used', exact: true });
    if (await commonlyUsed.getAttribute('aria-expanded') !== 'true') {
      await commonlyUsed.click();
      await pause(stepDelayMs);
    }

    const customFilterSet = page.getByRole('menuitem', { name: 'Custom filters set', exact: true });
    if (await customFilterSet.count()) {
      await customFilterSet.hover();
      await pause(stepDelayMs);
      const customMenu = page.locator('[role="menu"]:visible').last();
      const regionOption = customMenu.getByText(new RegExp(`^${region}$`, 'i')).last();
      if (await regionOption.count()) {
        await regionOption.click();
        await pause(stepDelayMs);
        continue;
      }
    }

    const location = page.getByRole('button', { name: 'Location', exact: true });
    await location.waitFor({ state: 'visible', timeout: 60_000 });
    await location.click();
    await pause(stepDelayMs);
    await clickLocationOption(page, region);
    await pause(stepDelayMs);
  }

  await ensureAdminSession(page);
  for (const region of targetRegions) {
    await page.getByRole('button', { name: new RegExp(`Location:\\s*${region}`, 'i') }).waitFor({ timeout: 120_000 });
  }
  await waitForUserListLoaded(page, filterLoadDelayMs);
}

async function syncOnce(page: Page) {
  await waitUntilLoggedIn(page);
  await waitForUserListLoaded(page);
  await selectRegionFiltersSequentially(page);
  await ensureAdminSession(page);
  await page.getByRole('menuitem', { name: 'Export users', exact: true }).waitFor({ timeout: 60_000 });
  await pause(stepDelayMs + 3_000);
  await page.getByRole('menuitem', { name: 'Export users', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Export active users' });
  console.log(`Waiting for Admin Center to create the export file; timeout: ${Math.round(downloadTimeoutMs / 60_000)} minutes...`);
  const downloadPromise = page.waitForEvent('download', { timeout: downloadTimeoutMs });
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const download = await downloadPromise;
  // Chờ download hoàn tất thật sự trước khi thao tác với file hoặc import DB.
  const downloadFailure = await download.failure();
  if (downloadFailure) throw new Error(`Export download failed: ${downloadFailure}`);
  const temporaryPath = await download.path();
  if (!temporaryPath) throw new Error('Export download completed without a file path.');
  await pause(exportSettleDelayMs);
  await fs.mkdir(downloadDir, { recursive: true });
  const suggestedName = download.suggestedFilename() || `users_${new Date().toISOString().replace(/[:.]/g, '-')}.csv`;
  const safeName = suggestedName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filePath = path.join(downloadDir, safeName);
  await fs.copyFile(temporaryPath, filePath);
  try {
    const result = await importCsvFiles([filePath]);
    console.log(`[${new Date().toISOString()}] Sync successful: ${result.totalRecords} accounts.`);
  } finally {
    await fs.rm(filePath, { force: true });
  }
}

async function clearLocationFilters(page: Page) {
  for (let attempt = 0; attempt < targetRegions.length + 2; attempt += 1) {
    const clearLocation = page.getByRole('button', { name: /Clear .*location.*filter/i }).first();
    if (!(await clearLocation.isVisible().catch(() => false))) break;
    await clearLocation.click();
    await clearLocation.waitFor({ state: 'hidden', timeout: 30_000 }).catch(() => undefined);
    await pause(stepDelayMs);
  }
}

async function ensureFilterBarReady(page: Page) {
  const commonlyUsed = page.getByRole('button', { name: 'Commonly used', exact: true });
  const location = page.getByRole('button', { name: 'Location', exact: true });

  if (await commonlyUsed.isVisible().catch(() => false)) return;
  if (await location.isVisible().catch(() => false)) return;

  // Sau khi export/filter, SPA đôi lúc giữ danh sách user nhưng chưa dựng lại
  // thanh filter. Reload Users để đưa giao diện về trạng thái ban đầu.
  await page.goto(ADMIN_USERS_URL, { waitUntil: 'domcontentloaded' });
  await waitForUserListLoaded(page, filterLoadDelayMs);
}

async function selectRegionFromLocationButton(page: Page, region: string) {
  const location = page.getByRole('button', { name: 'Location', exact: true });
  await location.waitFor({ state: 'visible', timeout: 60_000 });
  await location.click();
  await pause(stepDelayMs);
  await clickLocationOption(page, region);
}

async function selectSingleRegion(page: Page, region: string) {
  await ensureAdminSession(page);
  await clearLocationFilters(page);
  await ensureFilterBarReady(page);

  const commonlyUsed = page.getByRole('button', { name: 'Commonly used', exact: true });
  const commonlyUsedVisible = await commonlyUsed.isVisible().catch(() => false);

  if (commonlyUsedVisible) {
    // Sau khi xóa filter, Admin Center có thể render lại nút này chậm.
    if (await commonlyUsed.getAttribute('aria-expanded') !== 'true') {
      await commonlyUsed.click();
      await pause(stepDelayMs);
    }

    const customFilterSet = page.getByRole('menuitem', { name: 'Custom filters set', exact: true });
    if (await customFilterSet.count()) {
      await customFilterSet.hover();
      await pause(stepDelayMs);
      const customMenu = page.locator('[role="menu"]:visible').last();
      const regionOption = customMenu.getByText(new RegExp(`^${region}$`, 'i')).last();
      if (await regionOption.count()) await regionOption.click();
    }
  }

  if (!(await hasRegionFilter(page, region))) {
    // Một số lần Admin Center không render Commonly used sau khi filter đổi.
    // Nút Location là đường chọn tương đương và ổn định hơn trong trạng thái này.
    await selectRegionFromLocationButton(page, region);
  }

  await page.getByRole('button', { name: new RegExp(`Location:\\s*${region}`, 'i') }).waitFor({ timeout: 120_000 });
  await waitForUserListLoaded(page, filterLoadDelayMs);
}

async function exportCurrentRegion(page: Page, region: string) {
  await ensureAdminSession(page);
  await page.getByRole('menuitem', { name: 'Export users', exact: true }).waitFor({ timeout: 60_000 });
  await pause(stepDelayMs + 3_000);
  await page.getByRole('menuitem', { name: 'Export users', exact: true }).click();
  const dialog = page.getByRole('alertdialog', { name: 'Export active users' });
  console.log(`Exporting region ${region}; download timeout: ${Math.round(downloadTimeoutMs / 60_000)} minutes...`);
  const downloadPromise = page.waitForEvent('download', { timeout: downloadTimeoutMs });
  await dialog.getByRole('button', { name: 'Continue', exact: true }).click();
  const download = await downloadPromise;
  const downloadFailure = await download.failure();
  if (downloadFailure) throw new Error(`Export ${region} failed: ${downloadFailure}`);
  const temporaryPath = await download.path();
  if (!temporaryPath) throw new Error(`Export ${region} completed without a file path.`);
  await pause(exportSettleDelayMs);
  await fs.mkdir(downloadDir, { recursive: true });
  const safeName = `${region.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}.csv`;
  const filePath = path.join(downloadDir, safeName);
  await fs.copyFile(temporaryPath, filePath);
  return filePath;
}

async function syncRegionsOnce(page: Page) {
  await waitUntilLoggedIn(page);
  await waitForUserListLoaded(page);
  const files: string[] = [];
  try {
    for (const region of targetRegions) {
      await selectSingleRegion(page, region);
      files.push(await exportCurrentRegion(page, region));
    }
    const result = await importCsvFiles(files);
    console.log(`[${new Date().toISOString()}] Sync successful: ${result.totalRecords} accounts from ${targetRegions.join(' + ')}.`);
  } finally {
    await Promise.all(files.map((file) => fs.rm(file, { force: true })));
  }
}

async function main() {
  // Kiểm tra lịch sync trước khi mở Chrome. Khi dữ liệu còn mới,
  // tiến trình chỉ chờ trong nền và không mở Admin Center sớm.
  if (watch) {
    try {
      await waitForNextScheduledSync();
    } catch (error) {
      console.error('Could not read the previous sync status; starting sync now:', error);
    }
  }

  await fs.mkdir(profileDir, { recursive: true });
  let context: Awaited<ReturnType<typeof chromium.launchPersistentContext>> | undefined;
  let page: Page | undefined;

  try {
    do {
      let syncSucceeded = false;
      try {
        // Chỉ tạo Chrome khi đến hạn sync. Sau lần thành công, context sẽ
        // được đóng hoàn toàn trước khi bắt đầu thời gian chờ 3 giờ.
        if (!context) {
          console.log(`[${new Date().toISOString()}] Sync is due; opening Chrome Admin Center...`);
          context = await chromium.launchPersistentContext(profileDir, {
            executablePath: browserPath,
            headless: process.env.BOT_HEADLESS === 'true',
            acceptDownloads: true,
            viewport: { width: 1440, height: 1000 }
          });
          page = await getAdminPage(context);
        }

        if (!page) throw new Error('Admin Center page was not initialized.');
        await syncRegionsOnce(page);
        syncSucceeded = true;
      } catch (error) {
        console.error(`[${new Date().toISOString()}] Sync failed:`, error);
        try { await recordSyncFailure(error); } catch (logError) { console.error('Could not write the sync log:', logError); }
        if (!watch) throw error;
      }
      if (watch) {
        const nextDelayMs = syncSucceeded ? intervalMs : retryDelayMs;
        if (syncSucceeded) {
          await context?.close();
          context = undefined;
          page = undefined;
          console.log(`Waiting ${Math.round(intervalMs / 60_000)} minutes until the next synchronization...`);
        } else {
          console.log(`Synchronization failed; retrying in ${Math.max(1, Math.round(retryDelayMs / 1_000))} seconds...`);
        }
        await new Promise((resolve) => setTimeout(resolve, nextDelayMs));
      }
    } while (watch);
  } finally {
    await context?.close();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
