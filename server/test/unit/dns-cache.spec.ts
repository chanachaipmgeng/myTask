import assert from 'node:assert/strict';
import dns from 'node:dns';
import { createServer } from 'node:http';
import { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import { cachedLookup, rememberOutsideAddresses } from '../../src/common/dns-cache';

type Answer = { error?: NodeJS.ErrnoException; address?: string };

/** A name server that answers when told to, so a slow one needs no waiting. */
function nameServer() {
  const asked: string[] = [];
  const waiting: ((answer: Answer) => void)[] = [];
  const lookup = ((host: string, options: { all?: boolean }, done: (...args: unknown[]) => void) => {
    asked.push(host);
    waiting.push(({ error, address }) =>
      error ? done(error) : options.all ? done(null, [{ address, family: 4 }]) : done(null, address, 4),
    );
  }) as unknown as typeof dns.lookup;
  return { asked, lookup, answer: (answer: Answer) => waiting.shift()!(answer) };
}

const ask = (lookup: typeof dns.lookup, host: string, options: object = { all: true }) =>
  new Promise<unknown>((resolve, reject) =>
    lookup(host, options, (error: unknown, address: unknown) => (error ? reject(error) : resolve(address))),
  );

describe('remembering the addresses of outside servers', () => {
  const at = (address: string) => [{ address, family: 4 }];

  it('asks once for requests that come together and again only after five minutes', async () => {
    let now = 0;
    const server = nameServer();
    const lookup = cachedLookup(server.lookup, () => now);
    const both = Promise.all([ask(lookup, 'my.example.com'), ask(lookup, 'my.example.com')]);
    server.answer({ address: '10.0.0.1' });
    assert.deepEqual(await both, [at('10.0.0.1'), at('10.0.0.1')]);
    now = 4 * 60_000;
    assert.deepEqual(await ask(lookup, 'my.example.com'), at('10.0.0.1'));
    assert.equal(server.asked.length, 1);
  });

  it('answers from memory while it looks an older address up again', async () => {
    let now = 0;
    const server = nameServer();
    const lookup = cachedLookup(server.lookup, () => now);
    const first = ask(lookup, 'my.example.com');
    server.answer({ address: '10.0.0.1' });
    await first;
    now = 60 * 60_000;
    // Nobody waits for the name server, however slow it is.
    assert.deepEqual(await ask(lookup, 'my.example.com'), at('10.0.0.1'));
    assert.equal(server.asked.length, 2);
    server.answer({ address: '10.0.0.2' });
    assert.deepEqual(await ask(lookup, 'my.example.com'), at('10.0.0.2'));
    assert.equal(server.asked.length, 2);
  });

  it('keeps the known address when looking it up again fails, but never remembers a failure', async () => {
    let now = 0;
    const server = nameServer();
    const lookup = cachedLookup(server.lookup, () => now);
    const failed = ask(lookup, 'my.example.com');
    server.answer({ error: Object.assign(new Error('try again'), { code: 'EAI_AGAIN' }) });
    await assert.rejects(failed, /try again/);
    const next = ask(lookup, 'my.example.com');
    server.answer({ address: '10.0.0.1' });
    await next;
    now = 60 * 60_000;
    await ask(lookup, 'my.example.com');
    server.answer({ error: new Error('down') });
    assert.deepEqual(await ask(lookup, 'my.example.com'), at('10.0.0.1'));
  });

  it('does not use an address from the day before', async () => {
    let now = 0;
    const server = nameServer();
    const lookup = cachedLookup(server.lookup, () => now);
    const first = ask(lookup, 'my.example.com');
    server.answer({ address: '10.0.0.1' });
    await first;
    now = 25 * 60 * 60_000;
    const next = ask(lookup, 'my.example.com');
    server.answer({ address: '10.0.0.2' });
    assert.deepEqual(await next, at('10.0.0.2'));
  });

  it('keeps answers of another shape apart', async () => {
    const server = nameServer();
    const lookup = cachedLookup(server.lookup, () => 0);
    const list = ask(lookup, 'my.example.com', { all: true });
    server.answer({ address: '10.0.0.1' });
    const single = ask(lookup, 'my.example.com', {});
    server.answer({ address: '10.0.0.1' });
    assert.deepEqual([await list, await single], [at('10.0.0.1'), '10.0.0.1']);
  });

  it('never remembers our own containers, whose address changes when they are made again', async () => {
    const server = nameServer();
    const lookup = cachedLookup(server.lookup, () => 0);
    for (const host of ['db', 'localhost', 'db']) {
      const answer = ask(lookup, host);
      server.answer({ address: '172.18.0.2' });
      await answer;
    }
    assert.deepEqual(server.asked, ['db', 'localhost', 'db']);
  });

  it('is what a request to another server uses', async () => {
    const http = createServer((_req, res) => res.writeHead(200, { Connection: 'close' }).end('ok'));
    await new Promise<void>((ready) => http.listen(0, '127.0.0.1', () => ready()));
    const real = dns.lookup;
    let asked = 0;
    dns.lookup = ((_host: string, _options: object, done: (...args: unknown[]) => void) => {
      asked += 1;
      setImmediate(() => done(null, [{ address: '127.0.0.1', family: 4 }]));
    }) as unknown as typeof dns.lookup;
    try {
      rememberOutsideAddresses();
      const url = `http://my.example.com:${(http.address() as AddressInfo).port}/`;
      for (let i = 0; i < 3; i += 1) assert.equal(await (await fetch(url)).text(), 'ok');
      assert.equal(asked, 1);
    } finally {
      dns.lookup = real;
      http.close();
    }
  });
});
