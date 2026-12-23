import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { environmentBadge } from '../../../../shared/domain/deployment';
import { deploymentInfo } from '../../core/admin-settings';
import { ApiClient } from '../../core/api-client';
import { SfTooltipComponent } from '../../shared/sf/sf-tooltip/sf-tooltip';
import { ScorecardService } from '../../core/scorecard.service';
import { currentSession } from '../../core/session';
import { ThemeService } from '../../core/theme.service';
import { RevealDirective } from '../../shared/motion';

interface FlowStep {
  step: string;
  title: string;
  sub: string;
  tone: 'primary' | 'warning' | 'coral' | 'info' | 'success';
}

interface ModuleCard {
  icon: string;
  title: string;
  desc: string;
  tone: 'primary' | 'teal' | 'violet' | 'coral';
}

/** The ticket's way through the system, in the words the menus use. */
const FLOW: readonly FlowStep[] = [
  { step: '01', title: 'ใบงานเข้า', sub: 'ซิงก์จาก myProject · กำหนดส่งอัตโนมัติ', tone: 'primary' },
  { step: '02', title: 'จ่ายงาน', sub: 'งานรอจัด · โควตาหักวันลา', tone: 'warning' },
  { step: '03', title: 'พัฒนา & MR', sub: 'ผูก Branch / MR จาก GitLab', tone: 'coral' },
  { step: '04', title: 'ตรวจ QA', sub: 'วัดตรงเวลาตอนส่งเข้า QA', tone: 'info' },
  { step: '05', title: 'คะแนน', sub: 'ดัชนี Man-day 6 สายงาน', tone: 'success' },
];

/** One card per main menu group a member uses every day. */
const MODULES: readonly ModuleCard[] = [
  { icon: 'e-user', title: 'พื้นที่ของฉัน', desc: 'งานของฉัน คะแนน ปฏิทินและวันลา', tone: 'primary' },
  { icon: 'e-timeline-work-week', title: 'จัดการงาน', desc: 'ภาพรวม บอร์ด ไทม์ไลน์ งานรอจัด', tone: 'teal' },
  { icon: 'e-chart', title: 'คุณภาพ & คะแนน', desc: 'ตรวจ QA ใบงานและขอทบทวนคะแนน', tone: 'violet' },
  { icon: 'e-warning', title: 'ตรวจข้อมูล', desc: 'ใบงานข้อมูลไม่ครบ และตรวจเวลา', tone: 'coral' },
];

/**
 * Sign-in page: corporate Microsoft Entra ID only.
 * The OIDC round trip lands on /me (see auth.controller); errors come back as ?sso_error=.
 */
@Component({
  selector: 'app-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SfTooltipComponent, RevealDirective],
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class LoginPage {
  private readonly scorecard = inject(ScorecardService);
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  protected readonly theme = inject(ThemeService);

  protected readonly flow = FLOW;
  protected readonly modules = MODULES;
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
