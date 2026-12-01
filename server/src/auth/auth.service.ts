import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { Response } from 'express';
import { AccessRole, Person } from '../../../shared/domain/models';
import { randomToken } from '../common/crypto';
import { APP_CONFIG, AppConfig } from '../config';
import { Db } from '../db/db.service';
import {
  findPersonByEmail,
  findPersonByGitlabUsername,
  findPersonByOidcSubject,
  getPerson,
  linkPersonOidcSubject,
  upsertPerson,
} from '../data/people.repo';
import {
  createSession,
  deleteSession,
  deleteSessionsByPerson,
  findSessionPerson,
} from '../data/sessions.repo';
import { AuthUser, GitlabProfile, SESSION_COOKIE } from './auth.types';
import {
  OidcClaims,
  OidcTransaction,
  buildAuthorizeUrl,
  claimEmail,
  discover,
  emailDomainAllowed,
  exchangeCode,
  fetchJwks,
  verifyIdToken,
} from './oidc';

@Injectable()
export class AuthService {
  constructor(
    private readonly db: Db,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async userFromRequest(rawToken: string | undefined): Promise<AuthUser | null> {
    if (!rawToken) {
      return null;
    }
    const person = await findSessionPerson(this.db, rawToken);
    if (!person) {
      return null;
    }
    if (person.active === false) {
      await deleteSession(this.db, rawToken).catch(() => undefined);
      return null;
    }
    return { person, access: (person.access ?? 'member') as AccessRole };
  }

  async requireUser(rawToken: string | undefined): Promise<AuthUser> {
    const user = await this.userFromRequest(rawToken);
    if (!user) {
      throw new UnauthorizedException('login required');
    }
    return user;
  }

  gitlabAuthorizeUrl(state: string): string {
    const { url, clientId } = this.config.gitlab;
    if (!url || !clientId) {
      throw new UnauthorizedException('GitLab OAuth is not configured');
    }
    const callback = this.oauthCallbackUrl();
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'read_user',
      state,
    });
    return `${url}/oauth/authorize?${params.toString()}`;
  }

  oauthCallbackUrl(): string {
    if (this.config.oauthCallbackUrl) {
      return this.config.oauthCallbackUrl;
    }
    const baseAppUrl = this.config.appUrl.replace(/\/+$/, '');
    if (!this.config.production && /:4200$/.test(baseAppUrl)) {
      return `${baseAppUrl.replace(/:4200$/, `:${this.config.port}`)}/api/auth/gitlab/callback`;
    }
    return `${baseAppUrl}/api/auth/gitlab/callback`;
  }

  async exchangeGitlabCode(code: string): Promise<GitlabProfile> {
    const { url, clientId, clientSecret } = this.config.gitlab;
    if (!url || !clientId || !clientSecret) {
      throw new UnauthorizedException('GitLab OAuth is not configured');
    }
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: 'authorization_code',
      redirect_uri: this.oauthCallbackUrl(),
    });
    const tokenRes = await fetch(`${url}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) {
      throw new UnauthorizedException('GitLab token exchange failed');
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string };
    if (!tokenJson.access_token) {
      throw new UnauthorizedException('GitLab token missing');
    }
    const userRes = await fetch(`${url}/api/v4/user`, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!userRes.ok) {
      throw new UnauthorizedException('GitLab user fetch failed');
    }
    const profile = (await userRes.json()) as {
      id: number;
      username: string;
      name?: string;
      email?: string;
    };
    return {
      id: profile.id,
      username: profile.username,
      name: profile.name ?? profile.username,
      email: profile.email ?? null,
    };
  }

  async loginWithGitlabProfile(profile: GitlabProfile, res: Response): Promise<AuthUser> {
    let person = await findPersonByGitlabUsername(this.db, profile.username);
    if (!person) {
      const isBootstrap = this.config.gitlab.bootstrapAdmins.includes(profile.username.toLowerCase());
      if (!isBootstrap) {
        throw new UnauthorizedException('GitLab user is not linked to a person');
      }
      person = await upsertPerson(this.db, {
        id: `gl-${profile.username.toLowerCase()}`,
        nickname: profile.name || profile.username,
        fullName: profile.name || profile.username,
        role: 'Admin',
        level: 'Senior',
        track: 'Implement',
        plannedMd: 3.5,
        access: 'admin',
        email: profile.email,
        gitlabUsername: profile.username,
        teamId: '',
        active: true,
      });
    }
    if (person.active === false) {
      await deleteSessionsByPerson(this.db, person.id);
      throw new UnauthorizedException('บัญชีผู้ใช้งานถูกปิดใช้งาน');
    }
    return this.issueSession(person, res);
  }

  oidcEnabled(): boolean {
    return this.config.oidc.enabled;
  }

  oidcCallbackUrl(): string {
    if (this.config.oidc.callbackUrl) {
      return this.config.oidc.callbackUrl;
    }
    return this.oauthCallbackUrl().replace(/\/api\/auth\/gitlab\/callback$/,'/api/auth/oidc/callback');
  }

  async oidcAuthorizeUrl(tx: OidcTransaction): Promise<string> {
    const { issuerUrl, clientId, scopes } = this.config.oidc;
    if (!this.oidcEnabled()) {
      throw new UnauthorizedException('Corporate SSO is not configured');
    }
    const discovery = await discover(issuerUrl);
    return buildAuthorizeUrl(discovery, { clientId, redirectUri: this.oidcCallbackUrl(), scopes, tx });
  }

  /** Exchanges the code and returns verified ID-token claims. */
  async completeOidc(code: string, tx: OidcTransaction): Promise<OidcClaims> {
    const { issuerUrl, clientId, clientSecret } = this.config.oidc;
    if (!this.oidcEnabled()) {
      throw new UnauthorizedException('Corporate SSO is not configured');
    }
    const discovery = await discover(issuerUrl);
    const { idToken } = await exchangeCode(discovery, {
      clientId,
      clientSecret,
      redirectUri: this.oidcCallbackUrl(),
      code,
      verifier: tx.verifier,
    });
    const expected = { issuer: discovery.issuer, clientId, nonce: tx.nonce };
    try {
      return verifyIdToken(idToken, await fetchJwks(discovery.jwks_uri), expected);
    } catch (error) {
      // Keys rotate: retry once with a fresh JWKS before giving up.
      if (error instanceof Error && /signing key|signature/.test(error.message)) {
        return verifyIdToken(idToken, await fetchJwks(discovery.jwks_uri, true), expected);
      }
      throw error;
    }
  }

  /**
   * Maps verified claims to a person: by linked subject first, then by a unique email match
   * (which links the subject). Unknown users are refused unless listed as bootstrap admins.
   */
  async loginWithOidcClaims(claims: OidcClaims, res: Response): Promise<AuthUser> {
    const email = claimEmail(claims);
    if (!emailDomainAllowed(email, this.config.oidc.allowedEmailDomains)) {
      await this.db.audit(null, 'auth.oidc_denied', email, { reason: 'domain', sub: claims.sub });
      throw new UnauthorizedException('อีเมลนี้ไม่อยู่ในโดเมนที่อนุญาต');
    }
    let person = await findPersonByOidcSubject(this.db, claims.sub);
    if (!person && email) {
      person = await findPersonByEmail(this.db, email);
      if (person) {
        await linkPersonOidcSubject(this.db, person.id, claims.sub);
        await this.db.audit(person.id, 'auth.oidc_linked', person.id, { email });
      }
    }
    if (!person && email && this.config.oidc.bootstrapAdminEmails.includes(email)) {
      const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim() : email;
      person = await upsertPerson(this.db, {
        id: `sso-${email.split('@')[0]!.replace(/[^a-z0-9._-]/g, '')}`,
        nickname: name,
        fullName: name,
        role: 'Admin',
        level: 'Senior',
        track: 'Implement',
        plannedMd: 3.5,
        access: 'admin',
        email,
        teamId: '',
        active: true,
      });
      await linkPersonOidcSubject(this.db, person.id, claims.sub);
      await this.db.audit(person.id, 'auth.oidc_bootstrap_admin', person.id, { email });
    }
    if (!person) {
      await this.db.audit(null, 'auth.oidc_denied', email, { reason: 'not_linked', sub: claims.sub });
      throw new UnauthorizedException('บัญชีองค์กรนี้ยังไม่ได้ผูกกับพนักงานในระบบ กรุณาติดต่อแอดมิน');
    }
    if (person.active === false) {
      await deleteSessionsByPerson(this.db, person.id);
      throw new UnauthorizedException('บัญชีผู้ใช้งานถูกปิดใช้งาน');
    }
    return this.issueSession(person, res, 'oidc');
  }

  async loginAsPerson(personId: string, res: Response): Promise<AuthUser> {
    if (!this.config.devLogin) {
      throw new UnauthorizedException('dev login is disabled');
    }
    const person = await getPerson(this.db, personId);
    if (!person) {
      throw new UnauthorizedException('person not found');
    }
    if (person.active === false) {
      await deleteSessionsByPerson(this.db, person.id);
      throw new UnauthorizedException('บัญชีผู้ใช้งานถูกปิดใช้งาน');
    }
    return this.issueSession(person, res, 'dev');
  }

  async logout(rawToken: string | undefined, res: Response): Promise<void> {
    if (rawToken) {
      await deleteSession(this.db, rawToken);
    }
    res.clearCookie(SESSION_COOKIE, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.production,
    });
  }

  private async issueSession(person: Person, res: Response, method: 'gitlab' | 'oidc' | 'dev' = 'gitlab'): Promise<AuthUser> {
    const token = randomToken(32);
    const expires = new Date(Date.now() + this.config.sessionDays * 86_400_000);
    await createSession(this.db, person.id, token, expires);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.config.production,
      path: '/',
      expires,
    });
    await this.db.audit(person.id, 'auth.login', person.id, { access: person.access, method });
    return { person, access: (person.access ?? 'member') as AccessRole };
  }
}
