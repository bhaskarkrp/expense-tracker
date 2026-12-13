import type { SQLiteDatabase } from 'expo-sqlite';
import { type Permission, PermissionsAndroid, Platform } from 'react-native';
import { ExpenseCapture, type RawCapture } from '../../modules/expense-capture';
import { getSetting, setSetting } from '../db/repo';
import { ingestOne } from './ingestCore';

export { ingestOne };

const LAST_SCAN_KEY = 'sms_inbox_last_scan_ms';

export const captureAvailable = () => Platform.OS === 'android' && ExpenseCapture != null;

export async function hasSmsPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  const [a, b] = await Promise.all([
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS),
    PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS),
  ]);
  return a && b;
}

export async function requestCapturePermissions(): Promise<Record<string, string>> {
  const perms: Permission[] = [
    PermissionsAndroid.PERMISSIONS.RECEIVE_SMS,
    PermissionsAndroid.PERMISSIONS.READ_SMS,
  ];
  if (Number(Platform.Version) >= 33) perms.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  return PermissionsAndroid.requestMultiple(perms);
}

let syncing: Promise<number> | null = null;

/**
 * Pull everything captured while the app was closed:
 *  - the native queue (live SMS receiver + payment-app notifications)
 *  - the SMS inbox since the last scan (catches SMS missed while the phone killed the app)
 * Returns the number of new payments waiting for review.
 */
export function syncCaptures(db: SQLiteDatabase): Promise<number> {
  if (!captureAvailable()) return Promise.resolve(0);
  if (syncing) return syncing;
  const run = async () => {
    let added = 0;
    {
      const queued = ExpenseCapture!.getQueued();
      const items: RawCapture[] = [...queued];

      if (await hasSmsPermission()) {
        // First run: from the 1st of last month, so the current month is complete.
        const d = new Date();
        const firstScanFrom = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
        const last = Number(await getSetting(db, LAST_SCAN_KEY)) || firstScanFrom;
        const inbox = await ExpenseCapture!.readSmsInbox(last, 1000);
        items.push(...inbox.map((m) => ({ ...m, source: 'sms' })));
        const maxTs = inbox.reduce((a, m) => Math.max(a, m.timestamp), last);
        await setSetting(db, LAST_SCAN_KEY, String(maxTs));
      }

      items.sort((a, b) => a.timestamp - b.timestamp);
      for (const item of items) {
        if ((await ingestOne(db, item)) === 'new') added++;
      }
      if (queued.length) ExpenseCapture!.ackQueued(queued.map((q) => q.id));
    }
    return added;
  };
  syncing = run().finally(() => { syncing = null; });
  return syncing;
}
