import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackupGate, withBackupGate } from '../src/backup-gate.js';

function gateFixture() {
  const data = new Map();
  let serial = Promise.resolve();
  const state = {
    storage: {
      async get(key) { return structuredClone(data.get(key)); },
      async put(key, value) { data.set(key, structuredClone(value)); },
    },
    blockConcurrencyWhile(fn) {
      const next = serial.then(fn);
      serial = next.catch(() => {});
      return next;
    },
  };
  const gate = new BackupGate(state);
  const calls = [];
  const stub = { fetch(input, init) {
    calls.push(new URL(input).pathname);
    return gate.fetch(new Request(input, init));
  } };
  const env = {
    BACKUP_GATE_ENABLED: 'true',
    BACKUP_GATE: { idFromName: () => 1, get: () => stub },
    BACKUP_CONTROL_TOKEN: 'control-token',
  };
  return { env, calls };
}

function control(env, action, nonce) {
  return withBackupGate(new Request('https://example.test/api/_backup/' + action, {
    method: 'POST',
    headers: { authorization: 'Bearer control-token', 'content-type': 'application/json' },
    body: JSON.stringify({ nonce }),
  }), env, () => { throw new Error('must not route'); });
}

const request = new Request('https://example.test/api/example');

function fakeDatabase(query) {
  return {
    prepare(sql) {
      return {
        sql,
        bind() { return this; },
        first() { return query(sql); },
        all() { return query(sql); },
        raw() { return query(sql); },
        run() { return query(sql); },
      };
    },
    batch(statements) { return Promise.all(statements.map(stmt => query(stmt.sql))); },
  };
}

test('D1 and R2 reads make no gate calls even during backup', async () => {
  const { env, calls } = gateFixture();
  env.DB = fakeDatabase(async () => [{ ok: true }]);
  env.FILES = { get: async () => 'file' };
  await control(env, 'lock', 'a');
  const result = await withBackupGate(request, env, async ({ DB, FILES }) => {
    assert.deepEqual(await DB.prepare('SELECT ?;').bind(1).first(), [{ ok: true }]);
    assert.deepEqual(await DB.batch([DB.prepare('select 1')]), [[{ ok: true }]]);
    assert.equal(await FILES.get('file'), 'file');
    return new Response('ok');
  });
  assert.equal(result.status, 200);
  assert.deepEqual(calls, ['/lock']);
  assert.equal((await control(env, 'unlock', 'wrong')).status, 409);
  assert.equal((await control(env, 'unlock', 'a')).status, 200);
});

test('one lease covers D1 and R2 mutations until the request finishes', async () => {
  const { env, calls } = gateFixture();
  const events = [];
  env.DB = fakeDatabase(async sql => { events.push(sql); });
  env.FILES = {
    async put() { events.push('put'); },
    resumeMultipartUpload() {
      return { async complete() { events.push('complete'); } };
    },
  };
  const result = await withBackupGate(request, env, async ({ DB, FILES }) => {
    await Promise.all([
      DB.prepare('UPDATE items SET x=1 RETURNING x').first(),
      FILES.put('file', 'content'),
    ]);
    await DB.batch([DB.prepare('SELECT x FROM items'), DB.prepare('DELETE FROM items')]);
    await FILES.resumeMultipartUpload('file', 'upload-id').complete([]);
    return new Response('ok');
  });
  assert.equal(result.status, 200);
  assert.equal(events.length, 5);
  assert.deepEqual(calls, ['/acquire', '/release']);
});

test('backup rejects new mutations and waits for a write still in flight after the handler fails', async () => {
  const { env, calls } = gateFixture();
  const { promise: waiting, resolve: finish } = Promise.withResolvers();
  const { promise: started, resolve: start } = Promise.withResolvers();
  env.DB = fakeDatabase(async () => { start(); await waiting; });
  env.FILES = { async delete() { assert.fail('locked writes must not reach R2'); } };

  const active = withBackupGate(request, env, async ({ DB }) => {
    await Promise.all([DB.prepare('DELETE FROM items').run(), Promise.reject(new Error('failed'))]);
  });
  const rejected = assert.rejects(active, /failed/);
  await started;
  assert.equal((await (await control(env, 'lock', 'a')).json()).active, 1);
  const blocked = await withBackupGate(request, env, async ({ FILES }) => {
    try { await FILES.delete('file'); } catch { return new Response('handled'); }
  });
  assert.equal(blocked.status, 503);
  assert.equal(blocked.headers.get('retry-after'), '30');
  assert.equal(calls.includes('/release'), false);
  finish();
  await rejected;
  assert.deepEqual(await (await control(env, 'status', 'a')).json(), { locked: true, owned: true, active: 0 });
  assert.equal((await control(env, 'unlock', 'a')).status, 200);
});

test('writes and control fail closed when enabled without a gate', async () => {
  const { env } = gateFixture();
  delete env.BACKUP_GATE;
  env.DB = fakeDatabase(async () => { assert.fail('write must not reach D1'); });
  assert.equal((await control(env, 'lock', 'a')).status, 503);
  const result = await withBackupGate(request, env, async ({ DB }) => {
    await DB.prepare('INSERT INTO items VALUES (1)').all();
    return new Response('ok');
  });
  assert.equal(result.status, 503);
  assert.equal((await withBackupGate(new Request('https://example.test/api/_backup/status', { method: 'POST' }), env, () => new Response('bad'))).status, 401);
});
