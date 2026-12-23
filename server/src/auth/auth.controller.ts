import { Body, Controller, Get, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { Response } from 'express';
import { timingSafeEqualStr } from '../common/crypto';
import { APP_CONFIG, AppConfig } from '../config';
import { Db } from '../db/db.service';
import { AuthedRequest, Public, readSession } from './auth.guard';
import { AuthService } from './auth.service';
import { newTransaction, OidcTransaction } from './oidc';

const OIDC_TX_COOKIE = 'oidc_tx';

@Controller('api/auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  @Public()
  @Get('me')
  async me(@Req() req: AuthedRequest) {
    const user = req.authUser ?? null;
    if (!user) {
      return {
        authenticated: false,
        person: null,
        devLoginEnabled: this.config.devLogin,
        testLoginEnabled: Boolean(this.config.testLoginPassword),
        ssoProviders: this.ssoProviders(),
      };
    }
    return {
      authenticated: true,
      person: user.person,
      access: user.access,
      devLoginEnabled: this.config.devLogin,
      ssoProviders: this.ssoProviders(),
    };
  }

  private ssoProviders() {
    return {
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
    @Query('code') codeRaw: unknown,
    @Query('state') stateRaw: unknown,
    @Query('error') errorRaw: unknown,
    @Req() req: AuthedRequest,
    @Res() res: Response,
  ): Promise<void> {
    // A parameter given twice arrives as an array.
    const [code, state, error] = [codeRaw, stateRaw, errorRaw].map((v) => (typeof v === 'string' ? v : undefined));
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
  @Post('dev')
  async devLogin(@Body() body: { personId?: string }, @Res({ passthrough: true }) res: Response) {
    if (!body.personId) {
      return { ok: false, message: 'personId required' };
    }
    const user = await this.auth.loginAsPerson(body.personId, res);
    return { ok: true, person: user.person, access: user.access };
  }

  @Public()
  @Post('test')
  async testLogin(
    @Body() body: { personId?: unknown; password?: unknown },
    @Res({ passthrough: true }) res: Response,
  ) {
    const [personId, password] = [body?.personId, body?.password].map((v) => (typeof v === 'string' ? v.trim() : ''));
    const user = await this.auth.loginWithTestPassword(personId!, password!, res);
    return { ok: true, person: user.person, access: user.access };
  }

  @Public()
  @Post('logout')
  async logout(@Req() req: AuthedRequest, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(readSession(req), res);
    return { ok: true };
  }
}
