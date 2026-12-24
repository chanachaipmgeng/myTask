import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { environmentBadge } from '../../../../shared/domain/deployment';
import { deploymentInfo } from '../../core/admin-settings';
import { ApiClient } from '../../core/api-client';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';

/** Labels around the sign-in hub, in the words the menus use. */
const HUB = ['หน้าแรก', 'จัดการงาน', 'ภาพรวม', 'ทีม', 'คะแนน', 'ปฏิทิน'] as const;

/**
 * Sign-in page: corporate Microsoft Entra ID only.
 * The OIDC round trip lands on /me (see auth.controller); errors come back as ?sso_error=.
 */
@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfTooltipComponent],
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class LoginPage {
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly theme = inject(ThemeService);

  protected readonly hub = HUB;
  protected readonly year = new Date().getFullYear();

  protected readonly session = currentSession;
  protected readonly usingApi = this.scorecard.usingApi;
  protected readonly apiReady = this.scorecard.apiReady;
  protected readonly devLoginEnabled = this.scorecard.devLoginEnabled;
  protected readonly testLoginEnabled = this.scorecard.testLoginEnabled;
  protected readonly envBadge = computed(() => environmentBadge(deploymentInfo().env));
  protected readonly oidc = computed(() => this.scorecard.ssoProviders().oidc);
  protected readonly redirecting = signal(false);
  protected readonly devPersonId = signal('');
  protected readonly testPassword = signal('');
  protected readonly devBusy = signal(false);
  protected readonly devError = signal<string | null>(null);

  protected readonly ssoError = computed(() => {
    const code = this.route.snapshot.queryParamMap.get('sso_error');
    if (!code) return null;
    return code === 'not_linked'
      ? {
          title: 'บัญชีนี้ยังไม่ได้ผูกกับพนักงานในระบบ',
          detail: 'ให้แอดมินเปิดใช้งานชื่อของคุณที่ องค์กร & บุคลากร แล้วลองเข้าใหม่',
        }
      : {
          title: 'เข้าสู่ระบบด้วยบัญชี Microsoft ไม่สำเร็จ',
          detail: 'ลองใหม่อีกครั้ง ถ้ายังไม่ได้ให้ติดต่อแอดมินระบบ',
        };
  });

  protected startSso(): void {
    if (this.redirecting()) return;
    this.redirecting.set(true);
    window.location.href = '/api/auth/oidc';
  }

  protected continueSignedIn(): void {
    void this.router.navigateByUrl('/me', { replaceUrl: true });
  }

  protected async submitDevLogin(event?: Event): Promise<void> {
    event?.preventDefault();
    const id = this.devPersonId().trim();
    const password = this.testPassword();
    if (!id || this.devBusy() || (this.testLoginEnabled() && !password)) return;
    this.devBusy.set(true);
    this.devError.set(null);
    try {
      const res = await (this.testLoginEnabled() ? this.api.testLogin(id, password) : this.api.devLogin(id));
      if (res?.ok) {
        window.location.href = '/me';
      } else {
        this.devError.set(res?.message || 'เข้าสู่ระบบไม่สำเร็จ');
      }
    } catch (err) {
      this.devError.set(err instanceof Error ? err.message : 'ไม่พบ personId หรือบัญชีถูกปิดใช้งาน');
    } finally {
      this.devBusy.set(false);
    }
  }
}
