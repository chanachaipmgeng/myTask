import { BadRequestException, Body, Controller, Get, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { Response } from 'express';
import { randomToken, timingSafeEqualStr } from '../common/crypto';
import { APP_CONFIG, AppConfig } from '../config';
import { listPeople } from '../data/people.repo';
import { Db, DbProfile } from '../db/db.service';
import { AuthedRequest, Public, readSession } from './auth.guard';
import { AuthService } from './auth.service';
import { newTransaction, OidcTransaction } from './oidc';

const OIDC_TX_COOKIE = 'oidc_tx';
const DB_PROFILE_COOKIE = 'manday_db';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private dbInfo() {
    const switchable = this.db.hasDemoPool();
    return {
      active: this.db.activeProfile(),
      switchable,
      profiles: switchable
        ? [
            {
              id: 'primary' as const,
              label: 'ฐานข้อมูลจริง (manday)',
              description: 'ข้อมูลซิงก์จริงจาก myProject & GitLab',
            },
            {
              id: 'demo' as const,
              label: 'ชุดทดสอบเสมือนจริง (manday_demo)',
              description: '19 คน · 6 โปรเจกต์ · 137 ใบงานครบทุกเคส',
            },
          ]
        : [],
    };
  }

  @Public()
  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const user = req.authUser ?? null;
    if (!user) {
      return {
        authenticated: false,
        person: null,
        devLoginEnabled: this.config.devLogin,
        ssoProviders: this.ssoProviders(),
        db: this.dbInfo(),
      };
    }
    return {
      authenticated: true,
      person: user.person,
      access: user.access,
      devLoginEnabled: this.config.devLogin,
      ssoProviders: this.ssoProviders(),
      db: this.dbInfo(),
    };
  }

  @Public()
  @Post('select-db')
  async selectDb(
    @Body() body: { profile?: string },
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!this.db.hasDemoPool()) {
      throw new BadRequestException('Database switching is not enabled on this server');
    }
    const next: DbProfile = body.profile === 'demo' ? 'demo' : body.profile === 'primary' ? 'primary' : ('' as DbProfile);
    if (next !== 'primary' && next !== 'demo') {
      throw new BadRequestException('Invalid database profile');
    }
    if (next === 'demo') {
      const ok = await this.db.pingProfile('demo');
      if (!ok) {
        throw new BadRequestException('ไม่พบฐานข้อมูลชุดทดสอบ manday_demo — กรุณารัน npm run seed:demo ก่อน');
      }
    }
    // Clear existing session so the user logs cleanly into the chosen database
    await this.auth.logout(readSession(req), res);
    res.cookie(DB_PROFILE_COOKIE, next, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.production,
      path: '/',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
    return { ok: true, active: next };
  }

  private ssoProviders() {
    return {
      gitlab: Boolean(this.config.gitlab.url && this.config.gitlab.clientId),
      oidc: this.config.oidc.enabled ? { label: this.config.oidc.displayName } : null,
    };
  }

  @Public()
  @Get('oidc')
  async startOidc(@Res() res: Response): Promise<void> {
    if (!this.auth.oidcEnabled()) {
      res.status(404).send('Corporate SSO is not configured');
      return;
    }
    const tx = newTransaction();
    const url = await this.auth.oidcAuthorizeUrl(tx);
    res.cookie(OIDC_TX_COOKIE, `${tx.state}.${tx.nonce}.${tx.verifier}`, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.production,
      path: '/api/auth/oidc',
      maxAge: 600_000,
    });
    res.redirect(url);
  }

  @Public()
  @Get('oidc/callback')
  async oidcCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const cookies = req.cookies as Record<string, string> | undefined;
    const raw = cookies?.[OIDC_TX_COOKIE] ?? '';
    res.clearCookie(OIDC_TX_COOKIE, { path: '/api/auth/oidc' });
    const [txState, nonce, verifier] = raw.split('.');
    if (error) {
      res.redirect(`${this.config.appUrl}/login?sso_error=${encodeURIComponent(error.slice(0, 60))}`);
      return;
    }
    if (!code || !state || !txState || !nonce || !verifier || !timingSafeEqualStr(state, txState)) {
      res.status(400).send('Invalid OIDC state');
      return;
    }
    const tx: OidcTransaction = { state: txState, nonce, verifier };
    try {
      const claims = await this.auth.completeOidc(code, tx);
      await this.auth.loginWithOidcClaims(claims, res);
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const reason = status === 401 ? 'not_linked' : 'failed';
      await this.db.audit(null, 'auth.oidc_failed', null, {
        reason,
        message: err instanceof Error ? err.message.slice(0, 200) : 'unknown',
      });
      res.redirect(`${this.config.appUrl}/login?sso_error=${reason}`);
      return;
    }
    res.redirect(`${this.config.appUrl}/me`);
  }

  @Public()
  @Get('dev-roster')
  async devRoster() {
    if (!this.config.devLogin || this.config.production) {
      return { enabled: false, people: [] };
    }
    const rawPeople = await listPeople(this.db, true);
    return {
      enabled: true,
      people: rawPeople.map((p) => ({
        id: p.id,
        nickname: p.nickname,
        fullName: p.fullName,
        role: p.role,
        department: p.department ?? '',
        access: p.access ?? 'member',
      })),
    };
  }

  @Public()
  @Get('gitlab')
  startGitlab(@Res() res: Response): void {
    const state = randomToken(16);
    res.cookie('oauth_state', state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.production,
      path: '/',
      maxAge: 600_000,
    });
    res.redirect(this.auth.gitlabAuthorizeUrl(state));
  }

  @Public()
  @Get('gitlab/callback')
  async gitlabCallback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    const cookies = req.cookies as Record<string, string> | undefined;
    const expected = cookies?.['oauth_state'];
    res.clearCookie('oauth_state', { path: '/' });
    if (!code || !state || !expected || !timingSafeEqualStr(state, expected)) {
      res.status(400).send('Invalid OAuth state');
      return;
    }
    const profile = await this.auth.exchangeGitlabCode(code);
    await this.auth.loginWithGitlabProfile(profile, res);
    res.redirect(`${this.config.appUrl}/me`);
  }

  @Public()
  @Post('dev')
  async devLogin(@Body() body: { personId?: string }, @Res({ passthrough: true }) res: Response) {
    if (!body.personId) {
      return { ok: false, message: 'personId required' };
    }
    const user = await this.auth.loginAsPerson(body.personId, res);
    return { ok: true, person: user.person, access: user.access };
  }

  @Public()
  @Post('logout')
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(readSession(req), res);
    return { ok: true };
  }
}
