import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, it } from 'node:test';

const edge = resolve(__dirname, '../../../../../docker/edge');
const site = readFileSync(join(edge, 'site.conf'), 'utf8').replace(/^\s*#.*$/gm, '');

describe('https front door (docker/edge/site.conf)', () => {
  // nginx drops every inherited proxy_set_header in a location that sets one itself. That hid the
  // client address from the API: one rate limit for everybody, and a forged header got around it.
  it('sets proxy headers only outside the locations', () => {
    const locations = site.match(/location[^{]*\{[^}]*\}/g) ?? [];
    assert.ok(locations.length >= 2);
    assert.deepEqual(locations.filter((body) => body.includes('proxy_set_header')), []);
  });

  it('replaces the client address header instead of extending what the client sent', () => {
    assert.match(site, /proxy_set_header X-Forwarded-For \$remote_addr;/);
    assert.match(site, /proxy_set_header Host \$http_host;/);
    assert.match(site, /proxy_set_header X-Forwarded-Proto https;/);
  });
});

describe('https sites (docker/edge/40-sites.sh)', { skip: spawnSync('sh', ['-c', 'exit 0']).status !== 0 }, () => {
  /** The server blocks written for these domains: the catch-all first, then one per copy. */
  function serversFor(domains: { PRD_DOMAIN?: string; UAT_DOMAIN?: string; FRONT_PROXY?: string }): string[] {
    const dir = mkdtempSync(join(tmpdir(), 'edge-'));
    try {
      const out = join(dir, 'sites.conf').replace(/\\/g, '/');
      const run = spawnSync('sh', [join(edge, '40-sites.sh').replace(/\\/g, '/')], {
        env: { ...process.env, PRD_DOMAIN: '', UAT_DOMAIN: '', FRONT_PROXY: '', ...domains, SITES_CONF: out },
        encoding: 'utf8',
      });
      assert.equal(run.status, 0, run.stderr);
      return readFileSync(out, 'utf8').split(/^server /m).slice(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('gives a name nobody configured no certificate and no answer', () => {
    const [fallback, uat, ...rest] = serversFor({ UAT_DOMAIN: 'uat.example.com' });
    assert.match(fallback!, /listen 8443 ssl default_server;/);
    assert.match(fallback!, /ssl_reject_handshake on;/);
    assert.match(uat!, /server_name uat\.example\.com;/);
    assert.doesNotMatch(uat!, /allow|deny|default_server/);
    assert.equal(rest.length, 0);
  });

  // A browser that opens https://10.0.0.5 sends no name in the TLS handshake, so nginx uses the
  // catch-all's certificate. Rejecting that handshake made a server without a domain unreachable.
  it('answers the handshake for a copy opened by address, and still nothing else', () => {
    const [fallback, prd, uat] = serversFor({ PRD_DOMAIN: 'app.example.com', UAT_DOMAIN: '10.0.0.5' });
    assert.doesNotMatch(fallback!, /ssl_reject_handshake/);
    assert.match(fallback!, /ssl_certificate \/etc\/nginx\/certs\/10\.0\.0\.5\.crt;/);
    assert.match(fallback!, /return 444;/);
    assert.match(prd!, /server_name app\.example\.com;/);
    assert.match(uat!, /server_name 10\.0\.0\.5;/);
  });

  it('lets only private addresses open a copy that has a private address', () => {
    const uat = serversFor({ UAT_DOMAIN: '192.168.1.9' })[1]!;
    assert.match(uat, /allow 10\.0\.0\.0\/8;/);
    assert.match(uat, /deny all;/);
    assert.doesNotMatch(serversFor({ UAT_DOMAIN: '203.0.113.7' })[1]!, /deny all;/);
  });

  // A company proxy in front ends https itself and comes here on port 80. Sending it to https as if it
  // were a visitor made the browser go round in circles.
  it('answers the front proxy on port 80 and sends everyone else through it', () => {
    const servers = serversFor({ PRD_DOMAIN: 'app.example.com', FRONT_PROXY: '10.0.0.2' });
    const prd = servers.filter((body) => /server_name app\.example\.com;/.test(body));
    assert.equal(prd.length, 1);
    assert.match(prd[0]!, /listen 8080;/);
    assert.match(prd[0]!, /if \(\$realip_remote_addr != 10\.0\.0\.2\) \{\s*return 301 https:\/\/\$host\$request_uri;/);
    assert.match(prd[0]!, /include \/etc\/nginx\/snippets\/site\.conf;/);
    // No certificate of its own: the visitor sees the front proxy's.
    assert.doesNotMatch(prd[0]!, /ssl/);
  });

  it('takes the visitor address from the front proxy only', () => {
    const [, prd] = serversFor({ PRD_DOMAIN: 'app.example.com', FRONT_PROXY: '10.0.0.2' });
    assert.match(prd!, /set_real_ip_from 10\.0\.0\.2;/);
    assert.match(prd!, /real_ip_header X-Forwarded-For;/);
    // Recursive would step past the address the proxy added, to the ones a visitor can make up.
    assert.doesNotMatch(prd!, /real_ip_recursive on/);
  });

  it('keeps a copy opened by address off the front proxy', () => {
    const servers = serversFor({ PRD_DOMAIN: 'app.example.com', UAT_DOMAIN: '10.0.0.5', FRONT_PROXY: '10.0.0.2' });
    const uat = servers.filter((body) => /server_name 10\.0\.0\.5;/.test(body));
    assert.equal(uat.length, 1);
    assert.match(uat[0]!, /listen 8443 ssl;/);
    assert.match(uat[0]!, /deny 10\.0\.0\.2;\s*allow 10\.0\.0\.0\/8;/);
    assert.doesNotMatch(uat[0]!, /real_ip/);
  });

  it('refuses a front proxy that is not one address', () => {
    assert.throws(() => serversFor({ PRD_DOMAIN: 'app.example.com', FRONT_PROXY: '10.0.0.0/8' }));
  });
});
