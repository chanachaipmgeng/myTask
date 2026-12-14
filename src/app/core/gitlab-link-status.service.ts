import { Injectable, inject, signal } from '@angular/core';
import { GitLabLinkStatus, GitLabLinkStatusItem } from '../../../shared/domain/gitlab-username';
import type { BadgeTone } from '../shared/ui/badge';
import { ApiClient } from './api-client';

export const GITLAB_LINK_LABEL: Record<GitLabLinkStatus, { label: string; tone: BadgeTone; hint: string }> = {
  ok: { label: 'ซิงก์ Git ได้', tone: 'success', hint: 'พบชื่อผู้ใช้นี้ใน mygitplus' },
  'not-found': { label: 'ไม่พบใน mygitplus', tone: 'secondary', hint: 'ไม่มีบัญชีนี้ใน mygitplus — ระบบข้ามการดึงข้อมูล Git ของคนนี้' },
  empty: { label: 'ไม่ได้ผูก GitLab', tone: 'secondary', hint: 'ยังไม่ได้ตั้งชื่อผู้ใช้ GitLab' },
  unchecked: { label: 'Git ยังไม่ตรวจ', tone: 'info', hint: 'ยังไม่ได้ตรวจกับ mygitplus — จะตรวจตอนซิงก์ GitLab ครั้งถัดไป' },
};

/** Last GitLab check per person, loaded once and shared by the people pages. */
@Injectable({ providedIn: 'root' })
export class GitLabLinkStatusService {
  private readonly api = inject(ApiClient);
  private readonly byPerson = signal<ReadonlyMap<string, GitLabLinkStatusItem>>(new Map());
  readonly checkedAt = signal<string | null>(null);
  private loading: Promise<void> | null = null;

  /** Loads once per session; pass force after a sync or check. */
  load(force = false): Promise<void> {
    if (this.loading && !force) return this.loading;
    this.loading = this.api
      .gitlabLinkStatuses()
      .then((res) => {
        this.byPerson.set(new Map(res.items.map((item) => [item.personId, item])));
        this.checkedAt.set(res.checkedAt);
      })
      .catch(() => {
        this.loading = null;
      });
    return this.loading;
  }

  /** Null until loaded, or for people outside the list (inactive). */
  statusOf(personId: string): GitLabLinkStatusItem | null {
    return this.byPerson().get(personId) ?? null;
  }
}
