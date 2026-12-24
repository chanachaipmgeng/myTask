import { Signal, computed, effect, inject, signal } from '@angular/core';
import { formatDateTime } from '../shared/ui/date-format';
import { actualRole } from './admin-settings';
import { ApiClient } from './api-client';
import { ScorecardService } from './scorecard.service';

/**
 * Tells people that leave is filed in the HR system and synced here, and when it was last synced: no page has a
 * leave form. Call in an injection context.
 */
export function injectLeaveSyncNote(): Signal<string> {
  const api = inject(ApiClient);
  const scorecard = inject(ScorecardService);
  const syncedAt = signal<string | null>(null);
  const failed = signal(false);
  let requested = false;

  /** Admin fallback for servers without the leave sync-status endpoint. */
  const loadFromSources = async (): Promise<void> => {
    const res = await api.listDataSources();
    const latest = (res.sources ?? [])
      .filter((source) => source.kind === 'leaves' && source.enabled && source.lastSyncAt)
      .sort((a, b) => a.lastSyncAt!.localeCompare(b.lastSyncAt!))
      .pop();
    syncedAt.set(latest?.lastSyncAt ?? null);
    failed.set(latest?.lastStatus === 'error');
  };

  effect(() => {
    if (requested || !scorecard.usingApi()) return;
    requested = true;
    const isAdmin = actualRole() === 'admin';
    void api
      .getLeaveSyncStatus()
      .then((res) => {
        syncedAt.set(res.lastSyncAt ?? null);
        failed.set(res.lastStatus === 'error');
      })
      .catch(() => (isAdmin ? loadFromSources() : undefined))
      .catch(() => {
        /* best-effort: the note still explains where leave comes from */
      });
  });

  return computed(() => {
    const at = syncedAt();
    const sync = at
      ? ` · ซิงก์ล่าสุด ${formatDateTime(at)}${failed() ? ' (รอบล่าสุดไม่สำเร็จ)' : ''}`
      : scorecard.leaves().some((leave) => Boolean(leave.source) && leave.source !== 'manual')
        ? ' · มีรายการที่ซิงก์จากระบบ HR แล้ว'
        : '';
    return `ยื่นลาในระบบ HR (HRPlus) ตามปกติ — หน้านี้ไม่มีฟอร์มขอลา ระบบจะซิงก์วันลามาแสดงและหักโควตาให้เอง${sync} · ถ้าวันลาไม่ตรงกับระบบ HR ให้แจ้งผู้ดูแลระบบ`;
  });
}
