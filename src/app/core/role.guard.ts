import { inject } from '@angular/core';
import { CanActivateFn, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { actualRole, currentViewer, effectiveRole, setWorkspaceMode } from './admin-settings';
import { AccessRole } from './models';
import { ACCESS_LABEL_TH, roleNamesTh } from '../../../shared/domain/access-from-roles';
import { roleSatisfies } from '../../../shared/domain/rbac';
import { ScorecardService } from './scorecard.service';
import { currentSession } from './session';
import { ShellNotice } from './shell-notice';

/**
 * Where a blocked role lands. It must be a page that role can open, or the guard loops onto itself.
 * Manager opens what a lead opens (`roleSatisfies`); executive is sent to the people directory.
 */
export function fallbackPathFor(role: AccessRole): string {
  if (role === 'member') return '/me';
  if (role === 'admin' || role === 'lead' || role === 'manager') return '/team';
  return '/workspace/people';
}

/**
 * `requireRoles`, except that a signed-in member (or anyone viewing as a member) is sent to
 * `memberTarget` without a "no access" notice: that page already shows the member's own view of this one.
 * One guard, not two — Angular runs every guard of a route, so a separate `requireRoles` would still
 * raise its notice while the redirect wins.
 */
export function requireRolesOrSendMembers(
  memberTarget: (url: string, router: Router) => UrlTree | true,
  ...allowed: AccessRole[]
): CanActivateFn {
  return async (_route, state) => {
    const scorecard = inject(ScorecardService);
    const notice = inject(ShellNotice);
    const router = inject(Router);

    await scorecard.whenReady();

    if (currentSession() && scorecard.bootstrapState() !== 'error' && effectiveRole() === 'member') {
      return memberTarget(state.url, router);
    }
    return decideByRole(allowed, state, scorecard, notice, router);
  };
}

export function requireRoles(...allowed: AccessRole[]): CanActivateFn {
  return async (_route, state) => {
    const scorecard = inject(ScorecardService);
    const notice = inject(ShellNotice);
    const router = inject(Router);

    await scorecard.whenReady();

    return decideByRole(allowed, state, scorecard, notice, router);
  };
}

/** The role check itself, once the scorecard is ready. Takes its services as arguments: it runs after an `await`. */
function decideByRole(
  allowed: readonly AccessRole[],
  state: RouterStateSnapshot,
  scorecard: ScorecardService,
  notice: ShellNotice,
  router: Router,
): boolean | UrlTree {
  if (scorecard.bootstrapState() === 'error') {
    return false;
  }
  if (!currentSession()) {
    notice.warning('กรุณาเข้าสู่ระบบก่อนเข้าหน้านี้');
    return router.createUrlTree(['/login'], {
      queryParams: state?.url && state.url !== '/login' ? { returnUrl: state.url } : undefined,
    });
  }

  const role = effectiveRole();
  if (roleSatisfies(allowed, role)) {
    return true;
  }

  const trueRole = actualRole();
  if (roleSatisfies(allowed, trueRole)) {
    const targetMode: AccessRole = allowed.includes('lead') && trueRole !== 'member' ? 'lead' : trueRole;
    setWorkspaceMode(targetMode);
    return true;
  }

  notice.warning(`หน้านี้เปิดได้เฉพาะ${roleNamesTh(allowed)} · บัญชีของคุณเป็น${ACCESS_LABEL_TH[trueRole]}`);
  return router.createUrlTree([fallbackPathFor(trueRole)]);
}

/** Lead/admin เปิดโปรไฟล์ใครก็ได้ · member เปิดได้เฉพาะของตัวเอง */
export function requireSelfOrManager(): CanActivateFn {
  return async (route, state) => {
    const scorecard = inject(ScorecardService);
    const notice = inject(ShellNotice);
    const router = inject(Router);

    await scorecard.whenReady();

    if (scorecard.bootstrapState() === 'error') {
      return false;
    }
    if (!currentSession()) {
      notice.warning('กรุณาเข้าสู่ระบบก่อนเข้าหน้านี้');
      return router.createUrlTree(['/login'], {
        queryParams: state?.url && state.url !== '/login' ? { returnUrl: state.url } : undefined,
      });
    }

    const role = effectiveRole();
    if (role === 'admin' || role === 'executive' || role === 'manager' || role === 'lead') {
      return true;
    }

    const personId = route.paramMap.get('personId') ?? '';
    const selfId = currentSession()?.person.id ?? currentViewer().id;
    if (personId && personId === selfId) {
      return true;
    }

    notice.warning('ดูโปรไฟล์ของผู้อื่นได้เฉพาะหัวหน้าหรือผู้ดูแลระบบ');
    return router.createUrlTree(['/me']);
  };
}
