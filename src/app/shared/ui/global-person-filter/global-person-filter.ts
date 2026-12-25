import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  computed,
  inject,
  signal,
} from '@angular/core';
import { TICKET_PEOPLE_SCOPE_OPTIONS } from '../../../../../shared/domain/ticket-browse';
import { resolvePersonTeamId } from '../../../../../shared/domain/work-views';
import { Person } from '../../../core/models';
import { ScorecardService } from '../../../core/scorecard.service';
import { TicketBrowseBridge } from '../../../core/ticket-browse-bridge';
import { WorkspaceFilter } from '../../../core/workspace-filter';
import { FilterChipOption, FilterChipsComponent } from '../filter-chips/filter-chips';
import { PersonAvatarComponent } from '../person-avatar/person-avatar';

const STACK_LIMIT = 4;

/** 「เฉพาะฉัน / ของทีม / เลือกคน」บนแถบตัวกรองหลัก — ใช้สถานะของหน้าที่ต่อผ่าน TicketBrowseBridge */
@Component({
  selector: 'app-global-person-filter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FilterChipsComponent, PersonAvatarComponent],
  templateUrl: './global-person-filter.html',
  styleUrl: './global-person-filter.scss',
})
export class GlobalPersonFilterComponent {
  private readonly bridge = inject(TicketBrowseBridge);
  private readonly workspace = inject(WorkspaceFilter);
  private readonly scorecard = inject(ScorecardService);
  private readonly host = inject(ElementRef<HTMLElement>);


  protected readonly state = this.bridge.state;
  protected readonly pickerOpen = signal(false);
  protected readonly query = signal('');

  protected readonly scopeOptions: FilterChipOption[] = TICKET_PEOPLE_SCOPE_OPTIONS.map((o) => ({
    id: o.id,
    label: o.label,
  }));

  protected readonly scope = computed(() => this.state()?.peopleScope() ?? 'team');
  protected readonly selectedIds = computed(() => this.state()?.personIds() ?? []);

  /** คนที่เลือกได้ = ตามสิทธิ์ทีมของหน้านี้ + ทีม/กลุ่ม myProject ที่เลือกบนแถบหลัก */
  protected readonly candidates = computed<Person[]>(() => {
    const allowed = this.workspace.allowedTeams();
    const allowedSet = allowed ? new Set(allowed) : null;
    const team = this.workspace.teamId();
    const group = this.workspace.groupPersonIds();
    const groupSet = group ? new Set(group) : null;
    return this.scorecard
      .people()
      .filter((p) => {
        if (p.active === false) return false;
        const pTeam = resolvePersonTeamId(p);
        if (allowedSet && !allowedSet.has(pTeam)) return false;
        if (groupSet && !groupSet.has(p.id)) return false;
        return !team || pTeam === team;
      })
      .slice()
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'));
  });

  protected readonly filteredCandidates = computed(() => {
    const q = this.query().trim().toLowerCase();
    const rows = this.candidates();
    if (!q) return rows;
    return rows.filter((p) =>
      `${p.nickname} ${p.fullName ?? ''} ${p.jobTitle ?? ''}`.toLowerCase().includes(q),
    );
  });

  private readonly byId = computed(() => new Map(this.scorecard.people().map((p) => [p.id, p])));

  /** รูปที่โชว์ข้างชิป: เฉพาะฉัน = ตัวเอง · ของทีม = คนในทีม · เลือกคน = คนที่เลือก */
  protected readonly stack = computed<Person[]>(() => {
    const map = this.byId();
    if (this.scope() === 'mine') {
      const me = map.get(this.workspace.selfPersonId());
      return me ? [me] : [];
    }
    if (this.scope() === 'people') {
      return this.selectedIds()
        .map((id) => map.get(id))
        .filter((p): p is Person => !!p);
    }
    return this.candidates();
  });
  /** ชื่อคนในกองรูป (สำหรับ tooltip) */
  protected readonly stackTitle = computed(() => {
    const names = this.stack().map((p) => p.nickname);
    const head = names.slice(0, 12).join(', ');
    return names.length > 12 ? `${head} และอีก ${names.length - 12} คน` : head;
  });
  protected readonly stackVisible = computed(() => this.stack().slice(0, STACK_LIMIT));
  protected readonly stackOverflow = computed(() => Math.max(0, this.stack().length - STACK_LIMIT));

  protected readonly triggerLabel = computed(() => {
    const people = this.stack();
    if (!people.length) return 'เลือกคน…';
    if (people.length === 1) return people[0]!.nickname;
    return `${people.length} คน`;
  });

  protected personMeta(p: Person): string {
    const name = p.fullName && p.fullName !== p.nickname ? p.fullName : '';
    const place = p.department || p.jobTitle || p.role || '';
    return [name, place].filter(Boolean).join(' · ');
  }

  protected isSelected(id: string): boolean {
    return this.selectedIds().includes(id);
  }

  protected setScope(value: string): void {
    const state = this.state();
    if (!state) return;
    state.setPeopleScope(value);
    this.query.set('');
    this.pickerOpen.set(value === 'people' && this.selectedIds().length === 0);
  }

  protected togglePicker(): void {
    this.pickerOpen.update((open) => !open);
  }

  protected togglePerson(id: string): void {
    const state = this.state();
    if (!state) return;
    const current = state.personIds();
    state.setPersonIds(current.includes(id) ? current.filter((x) => x !== id) : [...current, id]);
  }

  protected clearPeople(): void {
    this.state()?.setPersonIds([]);
  }

  protected onQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value ?? '');
  }

  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    if (this.pickerOpen() && !this.host.nativeElement.contains(event.target as Node)) {
      this.pickerOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    this.pickerOpen.set(false);
  }
}
