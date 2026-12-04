import type { Tally } from '@tally/store';
import { download, today } from './format';
import { isNative } from './native';
import { toast } from './ui';

const DAY = 86_400_000;
export const BACKUP_EVERY_DAYS = 30;
const K = { last: 'tally.lastBackup', since: 'tally.dataSince', snooze: 'tally.backupSnooze' };

export interface BackupState { last: number | null; since: number | null; snoozeUntil: number | null }
type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

const num = (s: Storage, k: string): number | null => { try { const v = s.getItem(k); return v ? Number(v) || null : null; } catch { return null; } };
export const readBackupState = (s: Storage = localStorage): BackupState => ({ last: num(s, K.last), since: num(s, K.since), snoozeUntil: num(s, K.snooze) });
const put = (s: Storage, k: string, v: number) => { try { s.setItem(k, String(v)); } catch { /* storage unavailable: the reminder just won't be remembered */ } };

/** The clock for the reminder starts the first time there is data to lose. */
export const noteDataExists = (now: number, s: Storage = localStorage): void => { if (num(s, K.since) === null) put(s, K.since, now); };
export const markBackedUp = (now: number, s: Storage = localStorage): void => put(s, K.last, now);
export const snoozeBackup = (now: number, days = 7, s: Storage = localStorage): void => put(s, K.snooze, now + days * DAY);

/** Remind after 30 days without a backup (counted from the last backup, or from when data first appeared), unless snoozed. */
export function backupDue(st: BackupState, now: number, hasData: boolean): boolean {
  if (!hasData) return false;
  if (st.snoozeUntil !== null && now < st.snoozeUntil) return false;
  return now - Math.max(st.last ?? 0, st.since ?? now) > BACKUP_EVERY_DAYS * DAY;
}
export const daysSince = (st: BackupState, now: number): number | null => (st.last === null ? null : Math.floor((now - st.last) / DAY));

/** Save a file with every project in it. */
export async function backupNow(tally: Tally): Promise<boolean> {
  try {
    if (!(await download(`tally-backup-${today()}.json`, tally.exportAll()))) return false;      // cancelled in the save panel: not a backup
    markBackedUp(Date.now()); toast(isNative() ? 'Backup saved' : 'Backup saved to your downloads'); return true;
  } catch (e) { toast((e as Error).message); return false; }
}
