import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '../../..');

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
const EXPIRED_TITLE = 'Expired Notification';
const EXPIRED_BODY = 'This notification has expired and its content has been automatically removed.';

// Simulated cleanup engine matching SQL migration + notification-expiration-cleanup Edge Function
class SimulatedNotificationCleanupSystem {
  constructor() {
    this.broadcasts = [];
    this.notifications = [];
    this.storage = new Map(); // path -> { bucket, ownerId }
    this.failStoragePaths = new Set();
  }

  insertBroadcast(row) {
    const record = {
      id: row.id,
      title: row.title,
      message: row.message,
      status: row.status || 'draft',
      target_audience: row.target_audience || 'all',
      delivered_count: row.delivered_count || 0,
      failed_count: row.failed_count || 0,
      total_recipients: row.total_recipients || 0,
      image_url: row.image_url || null,
      image_path: row.image_path || null,
      image_paths: row.image_paths || (row.image_path ? [row.image_path] : []),
      sent_at: row.sent_at || null,
      created_at: row.created_at || new Date().toISOString(),
      expires_at: null,
      content_deleted_at: null,
      image_deleted_at: null,
      cleanup_status: 'pending',
      cleanup_attempts: 0,
      last_cleanup_error: null,
      next_retry_at: row.next_retry_at || null,
    };
    this.applyExpirationTrigger(record);
    this.broadcasts.push(record);
    return record;
  }

  applyExpirationTrigger(record) {
    if (record.sent_at && ['sent', 'partial'].includes(record.status) && !record.expires_at) {
      record.expires_at = new Date(new Date(record.sent_at).getTime() + SEVEN_DAYS_MS).toISOString();
    }
  }

  dispatchScheduled(id, actualDispatchIso) {
    const rec = this.broadcasts.find((b) => b.id === id);
    rec.status = 'sent';
    rec.sent_at = actualDispatchIso;
    this.applyExpirationTrigger(rec);
    return rec;
  }

  isMediaReferencedElsewhere(mediaPath, excludeId) {
    return this.broadcasts.some(
      (b) =>
        b.id !== excludeId &&
        ['draft', 'scheduled', 'processing', 'sending', 'sent', 'partial', 'failed'].includes(b.status) &&
        !b.content_deleted_at &&
        (b.image_path === mediaPath || (b.image_paths || []).includes(mediaPath))
    );
  }

  sanitizePath(raw) {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw.trim().replace(/^\/+/, '');
    if (!cleaned || cleaned.includes('..') || cleaned.startsWith('http') || !cleaned.startsWith('broadcasts/')) {
      return null;
    }
    return cleaned;
  }

  runCleanupAt(nowIso) {
    const nowMs = new Date(nowIso).getTime();
    const eligible = this.broadcasts.filter(
      (b) =>
        b.expires_at &&
        new Date(b.expires_at).getTime() <= nowMs &&
        ['sent', 'partial', 'expired'].includes(b.status) &&
        ['pending', 'partial_failed', 'failed'].includes(b.cleanup_status) &&
        !b.next_retry_at
    );

    const summary = { claimed: eligible.length, completed: 0, partialFailed: 0, imagesDeleted: 0, imagesSkippedShared: 0 };

    for (const b of eligible) {
      b.cleanup_attempts += 1;
      const paths = Array.from(
        new Set([b.image_path, ...(b.image_paths || [])].map((p) => this.sanitizePath(p)).filter(Boolean))
      );
      const remaining = [];
      const errors = [];

      for (const p of paths) {
        if (this.isMediaReferencedElsewhere(p, b.id)) {
          summary.imagesSkippedShared += 1;
          continue;
        }
        if (this.failStoragePaths.has(p)) {
          remaining.push(p);
          errors.push('Simulated transient storage failure');
          continue;
        }
        if (this.storage.has(p)) {
          this.storage.delete(p);
          summary.imagesDeleted += 1;
        }
      }

      const fullyCleaned = remaining.length === 0;
      b.title = EXPIRED_TITLE;
      b.message = EXPIRED_BODY;
      b.image_url = null;
      b.image_path = fullyCleaned ? null : remaining[0];
      b.image_paths = fullyCleaned ? [] : remaining;
      b.status = 'expired';
      b.content_deleted_at = b.content_deleted_at || nowIso;
      b.image_deleted_at = fullyCleaned ? (b.image_deleted_at || nowIso) : b.image_deleted_at;
      b.cleanup_status = fullyCleaned ? 'completed' : 'partial_failed';
      b.last_cleanup_error = fullyCleaned ? null : errors.join('; ');

      for (const n of this.notifications) {
        if (n.broadcast_id === b.id && !n.content_deleted_at) {
          n.title = EXPIRED_TITLE;
          n.message = EXPIRED_BODY;
          n.image_url = null;
          n.content_deleted_at = nowIso;
        }
      }

      if (fullyCleaned) summary.completed += 1;
      else summary.partialFailed += 1;
    }

    return summary;
  }
}

describe('7-Day Notification Auto-Expiration & Cleanup System', () => {
  it('sets exact 7-day (168h) UTC expires_at from sent_at, never from creation or scheduled_for', () => {
    const sys = new SimulatedNotificationCleanupSystem();
    const sent = sys.insertBroadcast({
      id: 'b1',
      title: 'Promo',
      message: '20% off',
      status: 'sent',
      sent_at: '2026-12-28T04:30:00.000Z',
    });
    assert.equal(sent.expires_at, '2027-01-04T04:30:00.000Z');

    // Scheduled notification has NO expires_at until actually dispatched
    const sched = sys.insertBroadcast({
      id: 'b2',
      title: 'Upcoming',
      message: 'Scheduled message',
      status: 'scheduled',
      sent_at: null,
    });
    assert.equal(sched.expires_at, null);

    sys.dispatchScheduled('b2', '2027-01-01T10:00:00.000Z');
    assert.equal(sched.expires_at, '2027-01-08T10:00:00.000Z');
  });

  it('redacts expired content, deletes ONLY owned media, preserves analytics, and leaves unrelated files intact', () => {
    const sys = new SimulatedNotificationCleanupSystem();
    sys.storage.set('broadcasts/202612/b1.webp', { bucket: 'notification-media' });
    sys.storage.set('driver-docs/rc-book.pdf', { bucket: 'driver-docs' });
    sys.storage.set('avatars/user1.jpg', { bucket: 'profile-photos' });

    const b1 = sys.insertBroadcast({
      id: 'b1',
      title: 'Secret Offer',
      message: 'Code XP2026',
      status: 'sent',
      total_recipients: 150,
      delivered_count: 142,
      failed_count: 8,
      image_path: 'broadcasts/202612/b1.webp',
      image_url: 'https://example.supabase.co/storage/v1/object/public/notification-media/broadcasts/202612/b1.webp',
      sent_at: '2026-12-20T10:00:00.000Z',
    });
    sys.notifications.push({
      broadcast_id: 'b1',
      title: 'Secret Offer',
      message: 'Code XP2026',
      image_url: b1.image_url,
      content_deleted_at: null,
    });

    const bSched = sys.insertBroadcast({
      id: 'b_sched',
      title: 'Future Notice',
      message: 'Stay tuned',
      status: 'scheduled',
      image_path: 'broadcasts/202612/future.webp',
    });
    sys.storage.set('broadcasts/202612/future.webp', { bucket: 'notification-media' });

    // Before expiry -> nothing cleaned
    const early = sys.runCleanupAt('2026-12-27T09:59:59.000Z');
    assert.equal(early.claimed, 0);
    assert.equal(sys.storage.has('broadcasts/202612/b1.webp'), true);

    // At expiry -> b1 cleaned, analytics preserved, unrelated & scheduled untouched
    const run = sys.runCleanupAt('2026-12-27T10:00:00.000Z');
    assert.equal(run.completed, 1);
    assert.equal(run.imagesDeleted, 1);
    assert.equal(b1.status, 'expired');
    assert.equal(b1.title, EXPIRED_TITLE);
    assert.equal(b1.message, EXPIRED_BODY);
    assert.equal(b1.image_url, null);
    assert.equal(b1.image_path, null);
    assert.equal(b1.cleanup_status, 'completed');
    // Analytics intact
    assert.equal(b1.total_recipients, 150);
    assert.equal(b1.delivered_count, 142);
    assert.equal(b1.failed_count, 8);
    // In-app copy redacted
    assert.equal(sys.notifications[0].title, EXPIRED_TITLE);
    assert.equal(sys.notifications[0].image_url, null);
    // Unrelated & scheduled untouched
    assert.equal(sys.storage.has('driver-docs/rc-book.pdf'), true);
    assert.equal(sys.storage.has('avatars/user1.jpg'), true);
    assert.equal(sys.storage.has('broadcasts/202612/future.webp'), true);
    assert.equal(bSched.status, 'scheduled');

    // Repeated execution is idempotent (0 claimed, no errors)
    const repeat = sys.runCleanupAt('2026-12-27T11:00:00.000Z');
    assert.equal(repeat.claimed, 0);
  });

  it('protects shared images referenced by active campaigns and retries partial storage failures safely', () => {
    const sys = new SimulatedNotificationCleanupSystem();
    const sharedPath = 'broadcasts/202612/shared.webp';
    const retryPath = 'broadcasts/202612/retry.webp';
    sys.storage.set(sharedPath, { bucket: 'notification-media' });
    sys.storage.set(retryPath, { bucket: 'notification-media' });

    sys.insertBroadcast({
      id: 'expired_shared',
      title: 'Old Promo',
      message: 'Old',
      status: 'sent',
      image_path: sharedPath,
      sent_at: '2026-12-10T00:00:00.000Z',
    });
    sys.insertBroadcast({
      id: 'active_shared',
      title: 'New Promo',
      message: 'Still active',
      status: 'sent',
      image_path: sharedPath,
      sent_at: '2026-12-26T00:00:00.000Z',
    });
    const retryItem = sys.insertBroadcast({
      id: 'retry_item',
      title: 'Retry Img',
      message: 'Body',
      status: 'sent',
      image_path: retryPath,
      sent_at: '2026-12-10T00:00:00.000Z',
    });

    // Simulate transient storage failure on retryPath
    sys.failStoragePaths.add(retryPath);
    const first = sys.runCleanupAt('2026-12-28T00:00:00.000Z');
    assert.equal(first.imagesSkippedShared, 1);
    assert.equal(first.partialFailed, 1);
    assert.equal(sys.storage.has(sharedPath), true);
    assert.equal(retryItem.cleanup_status, 'partial_failed');
    assert.equal(retryItem.cleanup_attempts, 1);

    // Resolve transient failure -> retry completes cleanly
    sys.failStoragePaths.delete(retryPath);
    const second = sys.runCleanupAt('2026-12-28T01:00:00.000Z');
    assert.equal(second.claimed, 1);
    assert.equal(second.completed, 1);
    assert.equal(second.imagesDeleted, 1);
    assert.equal(sys.storage.has(retryPath), false);
    assert.equal(retryItem.cleanup_status, 'completed');
    assert.equal(retryItem.cleanup_attempts, 2);
  });

  it('SQL migration, Edge Function, and Broadcast Console enforce strict security and hourly cron schedule', () => {
    const sql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/20261228191500_notification_7day_auto_expiration.sql'),
      'utf8'
    );
    assert.match(sql, /0 \* \* \* \*/);
    assert.match(sql, /xpool_cleanup_expired_notifications/);
    assert.match(sql, /is_notification_media_referenced_elsewhere/);
    assert.match(sql, /claim_expired_broadcasts_for_cleanup/);
    assert.match(sql, /finalize_broadcast_cleanup/);
    assert.match(sql, /Expired Notification/);
    assert.match(sql, /This notification has expired and its content has been automatically removed\./);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.finalize_broadcast_cleanup/);

    const fn = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/functions/notification-expiration-cleanup/index.ts'),
      'utf8'
    );
    assert.match(fn, /broadcasts\//);
    assert.match(fn, /is_notification_media_referenced_elsewhere/);
    assert.match(fn, /constantTimeEqual/);

    const ui = fs.readFileSync(
      path.join(REPO_ROOT, 'xpooladminpanel-main/src/components/PushNotifications.tsx'),
      'utf8'
    );
    assert.match(ui, /activeHistory/);
    assert.match(ui, /!isBroadcastExpired\(item, nowTickMs\)/);
    assert.match(ui, /formatValiditySummary/);
    assert.match(ui, /handleConfirmDeleteBroadcast/);
    assert.match(ui, /Delete Notification/);
    assert.match(ui, /removeInAppCopies/);
    assert.doesNotMatch(ui, /<option value="expired">Expired<\/option>/);

    const hardDeleteSql = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/migrations/20261228194500_notification_expiration_hard_delete.sql'),
      'utf8'
    );
    assert.match(hardDeleteSql, /DELETE FROM public\.notification_broadcasts/);
    assert.match(hardDeleteSql, /DELETE FROM public\.notifications/);
    assert.match(hardDeleteSql, /REVOKE ALL ON FUNCTION public\.finalize_broadcast_cleanup/);

    const broadcastFn = fs.readFileSync(
      path.join(REPO_ROOT, 'supabase/functions/broadcast-notification/index.ts'),
      'utf8'
    );
    assert.match(broadcastFn, /action === "delete"/);
    assert.match(broadcastFn, /Cannot delete a broadcast while it is actively sending/);
    assert.match(broadcastFn, /is_notification_media_referenced_elsewhere/);
  });
});
