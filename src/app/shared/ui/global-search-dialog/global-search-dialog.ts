import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import { resolvePersonTeamId } from '../../../../../shared/domain/work-views';
import { effectiveRole, openprojectProjectCatalog } from '../../../core/admin-settings';
import { ApiClient } from '../../../core/api-client';
import { GlobalSearchMode, GlobalSearchService } from '../../../core/global-search.service';
import { NavLeaf, leavesFor } from '../../../core/navigation';
import { canOpenPersonWorkspace } from '../../../core/person-nav';
import { ScorecardService } from '../../../core/scorecard.service';
import { SearchGroup, searchGroupOrder } from '../../../core/search-order';
import { ShellNotice } from '../../../core/shell-notice';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';
import { PersonAvatarComponent } from '../person-avatar/person-avatar';
import { TicketAssigneeComponent } from '../ticket-assignee/ticket-assignee';

type Hit =
  | { kind: 'ticket'; id: string; title: string; meta?: string }
  | { kind: 'person'; id: string; title: string }
  | { kind: 'project'; id: string | number; title: string; meta: string }
  | { kind: 'menu'; id: string; title: string; route: string };

interface LiveHit {
  id: string;
  title: string;
  status: string;
  from: 'local' | 'live';
}

const MODE_LABELS: Record<GlobalSearchMode, string> = {
  all: 'ทั้งหมด',
  tickets: 'ใบงาน',
  people: 'พนักงาน',
  projects: 'โปรเจกต์',
  menus: 'เมนู',
  live: 'ค้นหาสดใน myProject',
};

/** ⌘K search: one box, several search modes, keyboard ↑↓ + Enter, live myProject search. */
@Component({
  selector: 'app-global-search-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterChipsComponent, PersonAvatarComponent, TicketAssigneeComponent],
  templateUrl: './global-search-dialog.html',
  styleUrl: './global-search-dialog.scss',
})
export class GlobalSearchDialogComponent {
  protected readonly search = inject(GlobalSearchService);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly ticketDetail = inject(TicketDetailService);
  private readonly router = inject(Router);
  private readonly api = inject(ApiClient);
  private readonly notice = inject(ShellNotice);

  private readonly input = viewChild<ElementRef<HTMLInputElement>>('input');

  protected readonly query = signal('');
  protected readonly active = signal(0);
  protected readonly liveSearching = signal(false);
  protected readonly liveResults = signal<LiveHit[]>([]);
  private liveQuery = '';

  private readonly q = computed(() => this.query().trim().toLowerCase());
  /** Matches kept per kind (chip counts); «ทั้งหมด» shows the first 5 of each. */
  private readonly limit = computed(() => 30);
  private readonly shown = computed(() => (this.search.mode() === 'all' ? 5 : 30));

  private readonly allowedSet = computed(() => {
    const allowed = this.workspace.allowedTeams();
    return allowed ? new Set(allowed) : null;
  });

  private readonly tickets = computed<Hit[]>(() => {
    const q = this.q();
    if (!q) return [];
    const allowedSet = this.allowedSet();
    const allowedPeople = allowedSet
      ? new Set(this.scorecard.roster().filter((p) => allowedSet.has(resolvePersonTeamId(p))).map((p) => p.id))
      : null;
    return this.scorecard
      .tickets()
      .filter((t) => {
        if (allowedPeople && t.assigneeId && !allowedPeople.has(t.assigneeId)) return false;
        return t.id.toLowerCase().includes(q) || (t.title ?? '').toLowerCase().includes(q);
      })
      .slice(0, this.limit())
      .map((t) => ({ kind: 'ticket' as const, id: t.id, title: t.title ?? t.id, meta: t.closed ? 'ปิดแล้ว' : undefined }));
  });

  private readonly people = computed<Hit[]>(() => {
    const q = this.q();
    if (!q) return [];
    const allowedSet = this.allowedSet();
    return this.scorecard
      .roster()
      .filter((p) => {
        if (allowedSet && !allowedSet.has(resolvePersonTeamId(p))) return false;
        return p.id.toLowerCase().includes(q) || p.nickname.toLowerCase().includes(q) || p.fullName.toLowerCase().includes(q);
      })
      .slice(0, this.limit())
      .map((p) => ({
        kind: 'person' as const,
        id: p.id,
        title: !p.nickname || p.fullName.includes(p.nickname) ? p.fullName : `${p.nickname} · ${p.fullName}`,
      }));
  });

  private readonly projects = computed<Hit[]>(() => {
    const q = this.q();
    if (!q) return [];
    const allowedSet = this.allowedSet();
    return openprojectProjectCatalog()
      .filter((p) => {
        if (!p.active) return false;
        if (allowedSet && p.assignedTeamIds?.length && !p.assignedTeamIds.some((tid) => allowedSet.has(tid))) return false;
        return String(p.id).includes(q) || p.name.toLowerCase().includes(q) || p.identifier.toLowerCase().includes(q);
      })
      .slice(0, this.limit())
      .map((p) => ({ kind: 'project' as const, id: p.id || p.identifier, title: p.name, meta: p.identifier }));
  });

  private readonly menus = computed<Hit[]>(() => {
    const q = this.q();
    const leaves: NavLeaf[] = leavesFor(effectiveRole());
    return leaves
      .filter((l) => !q || l.text.toLowerCase().includes(q))
      .slice(0, q ? this.limit() : 8)
      .map((l) => ({ kind: 'menu' as const, id: l.id, title: l.text, route: l.route }));
  });

  /** Result groups for the current mode (empty query shows menus as shortcuts). */
  protected readonly groups = computed(() => {
    const mode = this.search.mode();
    if (mode === 'live') {
      return [
        {
          label: 'ผลค้นหาสด',
          hits: this.liveResults().map((r) => ({
            kind: 'ticket' as const,
            id: r.id,
            title: r.title,
            meta: r.from === 'live' ? 'myProject' : 'ในระบบ',
          })),
        },
      ].filter((g) => g.hits.length);
    }
    const byKind: Record<SearchGroup, () => { label: string; hits: Hit[] }> = {
      menus: () => ({ label: this.q() ? 'เมนู' : 'ไปที่เมนู', hits: this.menus() }),
      people: () => ({ label: 'พนักงาน', hits: this.people() }),
      tickets: () => ({ label: 'ใบงาน', hits: this.tickets() }),
      projects: () => ({ label: 'โปรเจกต์', hits: this.projects() }),
    };
    const groups = searchGroupOrder(this.q())
      .filter((kind) => mode === 'all' || mode === kind)
      .map((kind) => byKind[kind]());
    const shown = this.shown();
    return groups
      .map((g) => ({ ...g, label: g.hits.length > shown ? `${g.label} · ${shown} จาก ${g.hits.length}${g.hits.length >= 30 ? '+' : ''}` : g.label, hits: g.hits.slice(0, shown) }))
      .filter((g) => g.hits.length);
  });

  protected readonly flat = computed(() => this.groups().flatMap((g) => g.hits));

  protected readonly modeOptions = computed<FilterChipOption[]>(() => {
    const has = !!this.q();
    return (Object.keys(MODE_LABELS) as GlobalSearchMode[]).map((id) => ({
      id,
      label: MODE_LABELS[id],
      count:
        !has || id === 'all'
          ? null
          : id === 'tickets'
            ? this.countCapped(this.tickets())
            : id === 'people'
              ? this.countCapped(this.people())
              : id === 'projects'
                ? this.countCapped(this.projects())
                : id === 'menus'
                  ? this.countCapped(this.menus())
                  : this.liveResults().length || null,
    }));
  });

  protected readonly emptyText = computed(() => {
    if (this.search.mode() === 'live') {
      if (!this.q()) return 'พิมพ์เลขใบงานหรือคำค้น แล้วกด Enter เพื่อค้นหาสดใน myProject';
      return this.liveSearching() ? 'กำลังค้นหาใน myProject…' : 'กด Enter เพื่อค้นหาสดใน myProject';
    }
    return this.q() ? `ไม่พบ「${this.query().trim()}」ในหมวดนี้ — ลอง「ค้นหาสดใน myProject」` : 'พิมพ์เพื่อค้นหา';
  });

  constructor() {
    effect(() => {
      if (!this.search.open()) return;
      queueMicrotask(() => this.input()?.nativeElement.focus());
    });
    effect(() => {
      this.flat();
      this.active.set(0);
    });
  }

  private countCapped(list: readonly unknown[]): number | null {
    return list.length ? list.length : null;
  }

  protected placeholder(): string {
    const mode = this.search.mode();
    return mode === 'all' ? 'ค้นหาเมนู, พนักงาน, ใบงาน, โปรเจกต์...' : `ค้นหา${MODE_LABELS[mode]}...`;
  }

  protected setMode(id: string): void {
    this.search.mode.set(id as GlobalSearchMode);
    if (id === 'live' && this.q() && this.liveQuery !== this.q()) void this.runLive();
    queueMicrotask(() => this.input()?.nativeElement.focus());
  }

  protected onInput(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
    this.liveResults.set([]);
    this.liveQuery = '';
  }

  protected onKeydown(event: KeyboardEvent): void {
    const count = this.flat().length;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (count) this.active.set((this.active() + 1) % count);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) this.active.set((this.active() - 1 + count) % count);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const hit = this.flat()[this.active()];
      if (hit) this.pick(hit);
      else if (this.q()) {
        this.search.mode.set('live');
        void this.runLive();
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
    } else if (event.key === 'Tab' && !event.shiftKey && event.ctrlKey) {
      event.preventDefault();
    }
  }

  protected close(): void {
    this.search.close();
  }

  protected pick(hit: Hit): void {
    this.close();
    this.query.set('');
    this.liveResults.set([]);
    switch (hit.kind) {
      case 'ticket':
        this.ticketDetail.open(hit.id);
        return;
      case 'person':
        if (!canOpenPersonWorkspace(hit.id)) {
          this.notice.warning('ดูโปรไฟล์ของผู้อื่นได้เฉพาะหัวหน้าหรือผู้ดูแลระบบ');
          return;
        }
        void this.workspace.navigateWithFilter(['/workspace/people', hit.id]);
        return;
      case 'project':
        void this.router.navigate(['/org/projects', hit.id]);
        return;
      case 'menu':
        void this.router.navigateByUrl(hit.route);
        return;
    }
  }

  protected async runLive(): Promise<void> {
    const q = this.query().trim();
    if (!q) return;
    this.liveSearching.set(true);
    this.liveQuery = q.toLowerCase();
    try {
      if (this.scorecard.usingApi()) {
        const res = await this.api.liveSearchWorkItems(q);
        this.liveResults.set(
          [
            ...res.live.map((i) => ({ id: i.id, title: i.title, status: i.status, from: 'live' as const })),
            ...res.local.map((i) => ({ id: i.id, title: i.title, status: i.status, from: 'local' as const })),
          ]
            .filter((item, idx, all) => all.findIndex((x) => x.id === item.id) === idx)
            .slice(0, 30),
        );
      } else {
        this.liveResults.set(
          this.tickets().map((t) => ({ id: String(t.id), title: t.title, status: '', from: 'local' as const })),
        );
      }
    } catch (err) {
      this.notice.warning(err instanceof Error ? err.message : String(err), 'ค้นหาสดไม่สำเร็จ');
    } finally {
      this.liveSearching.set(false);
    }
  }

  protected indexOf(hit: Hit): number {
    return this.flat().indexOf(hit);
  }
}
