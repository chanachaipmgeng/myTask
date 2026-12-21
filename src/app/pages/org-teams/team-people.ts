import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { resolvePersonTeamId } from '../../../../shared/domain/work-views';
import { trackDisplayLabel } from '../../core/models';
import { ScorecardService } from '../../core/scorecard.service';
import { WorkspaceFilter } from '../../core/workspace-filter';
import {
  ProfileCardComponent,
  SectionCardComponent,
  StaggerDirective,
  levelToneMap,
  trackToneMap,
} from '../../shared/ui';

/**
 * แท็บ「คน」ใน /org/teams/:teamId — แสดงสมาชิกทีมภายในกรอบ Workspace ทีม
 * (เดิม redirect ออกไป /workspace/people ทำให้หลุดจากกรอบทีม)
 */
@Component({
  selector: 'app-team-people',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ProfileCardComponent, SectionCardComponent, StaggerDirective],
  template: `
    <app-section-card
      title="สมาชิกในทีม"
      subtitle="กดการ์ดเพื่อเปิด Workspace รายคน"
      [badge]="cards().length.toLocaleString('th-TH') + ' คน'"
      badgeTone="info"
    >
      @if (cards().length === 0) {
        <p class="m-0 py-6 text-center text-sm text-muted">ยังไม่มีสมาชิกที่ใช้งานอยู่ในทีมนี้</p>
      } @else {
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4 pb-16" appStagger [staggerStep]="40">
          @for (card of cards(); track card.id) {
            <app-profile-card
              variant="card"
              [personId]="card.id"
              [name]="card.nickname"
              [title]="card.nickname"
              [subtitle]="card.subtitle"
              [badges]="card.badges"
              [stats]="card.stats"
              [interactive]="true"
              cta="เปิด Workspace →"
              (activate)="openPerson(card.id)"
            />
          }
        </div>
      }
    </app-section-card>
  `,
})
export class TeamPeoplePage {
  private readonly route = inject(ActivatedRoute);
  private readonly scorecard = inject(ScorecardService);
  private readonly workspace = inject(WorkspaceFilter);

  private readonly teamId = toSignal(
    (this.route.parent ?? this.route).paramMap.pipe(map((p) => (p.get('teamId') ?? '').trim())),
    { initialValue: ((this.route.parent ?? this.route).snapshot.paramMap.get('teamId') ?? '').trim() },
  );

  protected readonly cards = computed(() => {
    const teamId = this.teamId();
    const rowsById = new Map(this.scorecard.personRows().map((r) => [r.id, r]));
    const tickets = this.scorecard.tickets();
    return this.scorecard
      .people()
      .filter((p) => p.active !== false && resolvePersonTeamId(p) === teamId)
      .sort((a, b) => a.nickname.localeCompare(b.nickname, 'th'))
      .map((person) => {
        const mine = tickets.filter((t) => t.assigneeId === person.id);
        const openCount = mine.filter((t) => !t.closed).length;
        const index = rowsById.get(person.id)?.index ?? 0;
        const trackLabel = trackDisplayLabel(person.track);
        return {
          id: person.id,
          nickname: person.nickname,
          subtitle: person.jobTitle || person.role,
          badges: [
            { label: trackLabel, tone: trackToneMap[person.track] ?? ('info' as const) },
            { label: person.level, tone: levelToneMap[person.level] ?? ('secondary' as const) },
          ],
          stats: [
            { label: 'ดัชนี', value: index.toFixed(1) },
            { label: 'ใบเปิด', value: openCount.toLocaleString('th-TH') },
            { label: 'ปิดแล้ว', value: (mine.length - openCount).toLocaleString('th-TH') },
          ],
        };
      });
  });

  protected openPerson(personId: string): void {
    if (!personId) return;
    void this.workspace.navigateWithFilter(['/workspace/people', personId]);
  }
}
