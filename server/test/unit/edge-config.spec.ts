import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';

const site = readFileSync(resolve(__dirname, '../../../../../docker/edge/site.conf'), 'utf8').replace(/^\s*#.*$/gm, '');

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
