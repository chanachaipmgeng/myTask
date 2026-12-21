import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { canOpenPersonWorkspace } from '../../../core/person-nav';
import { TicketDetailService } from '../../../core/ticket-detail.service';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { BadgeTone } from '../badge';
import { PersonAvatarComponent, PersonAvatarSize } from '../person-avatar/person-avatar';
import { StatusBadgeComponent } from '../status-badge/status-badge';

export type ProfileCardVariant = 'list' | 'card' | 'panel';

export interface ProfileCardStat {
  label: string;
  value: string;
}

export interface ProfileCardBadge {
  label: string;
  tone?: BadgeTone;
}

export function lookupTeamName(
  teamId: string | null | undefined,
  teams: readonly { id: string; name: string }[],
): string {
  if (!teamId) return 'ยังไม่จัดทีม';
  return teams.find((team) => team.id === teamId)?.name ?? teamId;
}

/**
 * การ์ดตัวตนชุดเดียวสามความหนา
 * - list: แถวรายชื่อ
 * - card: ตัวกลาง โชว์ทีมและตัวเลขสั้น
 * - panel: แผงเต็มพร้อมแถบดัชนี
 */
@Component({
  selector: 'app-profile-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PersonAvatarComponent, StatusBadgeComponent],
  templateUrl: './profile-card.html',
  styleUrl: './profile-card.scss',
  host: {
    '[class.is-list]': 'variant() === "list"',
    '[class.is-card]': 'variant() === "card"',
    '[class.is-panel]': 'variant() === "panel"',
    '[class.is-selected]': 'selected()',
    '[class.is-interactive]': 'interactive()',
    '[attr.role]': 'interactive() ? "button" : "article"',
    '[attr.tabindex]': 'interactive() ? 0 : null',
    '(click)': 'onActivate()',
    '(keydown.enter)': 'onActivate()',
    '(keydown.space)': 'onKeySpace($event)',
  },
})
export class ProfileCardComponent {
  private readonly workspace = inject(WorkspaceFilter);
  private readonly ticketDetail = inject(TicketDetailService);

  readonly variant = input<ProfileCardVariant>('card');
  readonly personId = input<string | null | undefined>(null);
  /** ชื่อที่ใช้วาดอวาตาร์ เมื่อไม่ส่งจะใช้ title */
  readonly name = input('');
  readonly title = input('');
  readonly subtitle = input('');
  readonly team = input('');
  readonly markIcon = input('e-icons e-home');
  readonly badges = input<readonly ProfileCardBadge[]>([]);
  readonly stats = input<readonly ProfileCardStat[]>([]);
  readonly index = input<number | null>(null);
  readonly indexLabel = input('');
  readonly indexTone = input<'good' | 'warn' | 'low' | ''>('');
  readonly cta = input('');
  readonly selected = input(false);
  readonly interactive = input(false);
  readonly activate = output<void>();

  protected readonly hasPerson = computed(() => Boolean(this.personId() || this.name()));
  protected readonly avatarSize = computed<PersonAvatarSize>(() => {
    if (this.variant() === 'list') return 'sm';
    if (this.variant() === 'panel') return 'lg';
    return 'md';
  });
  protected readonly avatarName = computed(() => this.name() || this.title());
  protected readonly workspaceHref = computed(() => {
    const id = this.personId()?.trim() ?? '';
    return canOpenPersonWorkspace(id) ? `/workspace/people/${encodeURIComponent(id)}` : '';
  });
  protected readonly resolvedTone = computed(() => {
    const given = this.indexTone();
    if (given) return given;
    const index = this.index();
    if (index == null || index <= 0) return '';
    if (index >= 75) return 'good';
    if (index >= 60) return 'warn';
    return 'low';
  });
  protected readonly showBar = computed(
    () => this.variant() === 'panel' && this.index() != null,
  );
  protected readonly barWidth = computed(() => {
    const index = this.index() ?? 0;
    return Math.max(0, Math.min(100, index));
  });
  /** A badge that repeats the team name (team「Implement」+ track「Implement」) says nothing new. */
  protected readonly visibleBadges = computed(() => {
    const team = this.team().trim().toLowerCase();
    return team ? this.badges().filter((badge) => badge.label.trim().toLowerCase() !== team) : this.badges();
  });
  protected readonly showTags = computed(
    () => this.variant() !== 'list' && (Boolean(this.team()) || this.visibleBadges().length > 0),
  );

  protected openWorkspace(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    const id = this.personId()?.trim() ?? '';
    if (!canOpenPersonWorkspace(id)) return;
    this.ticketDetail.close();
    void this.workspace.navigateWithFilter(['/workspace/people', id]);
  }

  protected onActivate(): void {
    if (!this.interactive()) return;
    this.activate.emit();
  }

  protected onKeySpace(event: Event): void {
    if (!this.interactive()) return;
    event.preventDefault();
    this.activate.emit();
  }
}
