import { requireOptionalNativeModule, type EventSubscription } from 'expo';

export interface RawCapture {
  id: string;
  source: string; // 'sms' | 'notification:<package>'
  sender: string;
  body: string;
  timestamp: number; // ms since epoch
}

interface NativeExpenseCapture {
  getQueued(): RawCapture[];
  ackQueued(ids: string[]): void;
  readSmsInbox(sinceMs: number, limit: number): Promise<Omit<RawCapture, 'source'>[]>;
  isNotificationAccessGranted(): boolean;
  openNotificationAccessSettings(): void;
  isIgnoringBatteryOptimizations(): boolean;
  requestIgnoreBatteryOptimizations(): void;
  openAppSettings(): void;
  hasInternetPermission(): boolean;
  simulateSms(sender: string, body: string): void;
  addListener(event: 'onCapture', listener: () => void): EventSubscription;
}

/** null in Expo Go or on platforms without the native module (automatic capture unavailable). */
export const ExpenseCapture = requireOptionalNativeModule<NativeExpenseCapture>('ExpenseCapture');
