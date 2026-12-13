import { describe, expect, it } from 'vitest';
import pkg from '../../package.json';
import { APP_VERSION } from '../../src/core/domain/app-meta';
import { REMINDER_CHANNEL_ID, reminderNotificationId } from '../../src/adapters/native/notification-helpers';

describe('Release polish & notification determinism', () => {
  it('keeps APP_VERSION synced with package.json', () => {
    expect(APP_VERSION).toBe(pkg.version);
  });

  it('generates stable deterministic notification identifiers per reminder across restarts', () => {
    expect(REMINDER_CHANNEL_ID).toBe('muki-reminders');
    expect(reminderNotificationId('rem_123')).toBe('muki_rem_rem_123');
    expect(reminderNotificationId('rem_123')).toBe(reminderNotificationId('rem_123'));
    expect(reminderNotificationId('rem_123')).not.toBe(reminderNotificationId('rem_456'));
  });
});
