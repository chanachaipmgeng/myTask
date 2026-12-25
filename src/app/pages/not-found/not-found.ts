import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import { EmptyStateComponent, PageHeadComponent, PageWorkspaceComponent } from '../../shared/ui';

/** Unknown addresses stay on the URL the person typed and say the page is missing. */
@Component({
  selector: 'app-not-found',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [EmptyStateComponent, PageHeadComponent, PageWorkspaceComponent],
  template: `
    <app-page-workspace asideMode="none">
      <app-page-head
        head
        title="ไม่พบหน้านี้"
        description="ลิงก์นี้อาจพิมพ์ผิด ถูกย้าย หรือไม่มีในระบบแล้ว"
      />
      <app-empty-state
        title="ไม่พบหน้านี้"
        [detail]="'ไม่มีหน้าสำหรับ ' + requestedPath() + ' · กดกลับหน้าแรกเพื่อทำงานต่อ'"
        actionLabel="กลับหน้าแรก"
        actionRoute="/me"
        iconCss="e-icons e-circle-info"
      />
    </app-page-workspace>
  `,
})
export class NotFoundPage {
  private readonly router = inject(Router);

  protected requestedPath(): string {
    const path = this.router.url.split('?')[0] || '/';
    return path;
  }
}
