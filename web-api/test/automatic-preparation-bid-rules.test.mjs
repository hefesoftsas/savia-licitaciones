import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { mapTedNoticeToProcess } from '../src/ted-europa.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

let buildDir, workerScript;
before(async () => {
  buildDir = await mkdtemp(join(tmpdir(), 'savia-autopilot-bid-rules-'));
  execFileSync('pnpm', ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', buildDir], {
    cwd: root,
    stdio: 'pipe',
    env: { ...process.env, CLOUDFLARE_SEND_METRICS: 'false' },
  });
  workerScript = await readFile(join(buildDir, 'index.js'), 'utf8');
});
after(async () => {
  if (buildDir) await rm(buildDir, { recursive: true, force: true });
});

async function createDraftEnv({market='CO'}={}) {
  const worker = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: workerScript,
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      d1Databases: { DB: 'automatic-prep-bid-rules-test' },
      r2Buckets: ['FILES'],
      bindings: {
        AUTH_ALLOW_REGISTRATION: 'true',
        BETTER_AUTH_SECRET: 'test-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
        BETTER_AUTH_URL: 'http://localhost',
        CREDENTIAL_KEY_HEX: '11'.repeat(32),
        CREDENTIAL_KEY_ID: 'test',
      },
    }),
  );
  const db = await worker.getD1Database('DB');
  for (const file of (await readdir(join(root, 'migrations'))).filter(x => x.endsWith('.sql')).sort()) {
    for (const sql of (await readFile(join(root, 'migrations', file), 'utf8')).split(';').map(x => x.trim()).filter(Boolean)) {
      await db.prepare(sql).run();
    }
  }
  try {
    const req = (path, options = {}) => worker.dispatchFetch(`http://localhost${path}`, options);
    const post = (path, body, headers = {}) =>
      req(path, { method: 'POST', headers: { origin: 'http://localhost', 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

    const signup = await post('/api/auth/sign-up/email', { name: 'alice', email: 'alice@example.com', password: 'password-123456' });
    assert.equal(signup.status, 200);
    const alice = signup.headers.get('set-cookie').split(';')[0];

    const project = (await (await post('/api/projects', { title: 'Proyecto reglas', market }, { cookie: alice })).json()).project;
    const path = `/api/projects/${project.id}`;
    await req(`${path}/technical-plan`, { headers: { cookie: alice } });
    const file = (await (await req(`${path}/files`, { method: 'POST', headers: { cookie: alice, origin: 'http://localhost', 'x-file-name': 'pliego.txt', 'content-type': 'text/plain' }, body: 'Pliego' })).json()).file;
    const pairing = await (await post('/api/runner-pairings', {}, { cookie: alice })).json();
    const runner = await (await post('/api/runners/pair', { code: pairing.code, name: 'Equipo' })).json();
    const agent = { authorization: `Bearer ${runner.token}` };
    const url = `${path}/automatic-preparation`;
    const command = (action, extra = {}) => post(url, { action, ...extra }, { cookie: alice });
    const state = async () => (await (await req(url, { headers: { cookie: alice } })).json()).preparation;
    const kinds = ['analyze', 'generate-roots', 'expand-outline', 'generate-facts', 'generate-batch', 'export-word', 'export-envelopes'].map(kind => `technical-plan.${kind}`);
    const claim = async () => {
      const response = await post('/api/runner/jobs/claim', { kinds, supportsBidDocuments: true, localModel: true }, agent);
      assert.equal(response.status, 200, await response.clone().text());
      return response.json();
    };
    const claimNext = async expected => {
      for (let i = 0; i < 8; i++) {
        const result = await claim();
        if (result.job) {
          assert.equal(result.job.kind, `technical-plan.${expected}`);
          return result;
        }
      }
      assert.fail(`No job queued: ${JSON.stringify(await state())}`);
    };
    const complete = async ({ job, lease }, result, status = 'succeeded') => {
      const response = await post(`/api/runner/jobs/${job.id}/complete`, { lease, status, result }, agent);
      assert.equal(response.status, 200, await response.clone().text());
    };

    assert.equal((await command('start', { fileIds: [file.id], localRunner: true, language: 'es', consent: true })).status, 200);
    const incompleteResponseRequirements = market==='ES'
      ? 'Requisitos de la oferta\n\n```json\n{"bidDocuments":{"separate":true,"economicAnnex":null,"pageLimit":12,"format":{"font":"Arial","fontSize":11}}}\n```'
      : 'Requisitos de la oferta\n\n```json\n{"bidDocuments":{"separate":true,"economicAnnex":null,"pageLimit":null,"format":{}}}\n```';
    for (const [category, content] of [
      ['project-overview', 'Resumen del proyecto'],
      ['technical-score', 'No hay puntuación técnica.'],
      ['response-requirements', incompleteResponseRequirements],
    ]) {
      const active = await claimNext('analyze');
      assert.equal(active.job.payload.category, category);
      await complete(active, { content });
    }

    const chapter = { id: crypto.randomUUID(), title: 'Metodología', description: 'Alcance técnico', attr: '技术', content_mode: 'ai-generate' };
    const rootsJob = await claimNext('generate-roots');
    await complete(rootsJob, { outline: [chapter] });
    const expandJob = await claimNext('expand-outline');
    await complete(expandJob, { outline: [chapter], warnings: [] });
    const factsJob = await claimNext('generate-facts');
    await complete(factsJob, { groups: [{ id: 'plazo', title: 'Plazo', content: 'Dos meses' }] });

    const fixture = { worker, command, state, claim, claimNext, complete, req, post, agent, chapterId: chapter.id, path, cookie: alice };
    if (market === 'ES') return fixture;

    for (let i = 0; i < 4; i++) {
      assert.equal((await claim()).job, null);
      if ((await state()).status === 'blocked') break;
    }
    const blocked = await state();
    assert.equal(blocked.status, 'blocked');
    assert.equal(blocked.stage, 'draft');
    assert.equal(blocked.reason, 'bid_document_rules_incomplete');

    return fixture;
  } catch (error) {
    await worker.dispose();
    throw error;
  }
}

test('bloquea bid_document_rules_incomplete, valida bidDocumentRules y desbloquea borrador estándar', async () => {
  const { worker, command, claimNext } = await createDraftEnv();
  try {
    for (const invalid of ['bad', [], { separate: true }, { separate: true, economicAnnex: 0 }, { separate: true, economicAnnex: 1000 }, { separate: true, economicAnnex: 3, pageLimit: 501 }]) {
      assert.equal((await command('resume', { bidDocumentRules: invalid })).status, 400);
    }
    assert.equal((await command('resume', { bidDocumentRules: { separate: false } })).status, 200);
    const batch = await claimNext('generate-batch');
    assert.equal(batch.job.payload.technicalOnly, undefined);
    assert.equal(batch.job.payload.instructions, undefined);
  } finally {
    await worker.dispose();
  }
});

test('desbloquea bid_document_rules_incomplete con anexo económico y límite de páginas', async () => {
  const { worker, command, claimNext } = await createDraftEnv();
  try {
    assert.equal((await command('resume', { bidDocumentRules: { separate: true, economicAnnex: 3, pageLimit: 20 } })).status, 200);
    const batch = await claimNext('generate-batch');
    assert.equal(batch.job.payload.technicalOnly, true);
    assert.match(batch.job.payload.instructions, /4200/);
  } finally {
    await worker.dispose();
  }
});

test('bloquea word_page_limit_exceeded y permite actualizar o quitar pageLimit', async () => {
  const { worker, command, state, claim, claimNext, complete, req, post, agent, chapterId } = await createDraftEnv();
  try {
    assert.equal((await command('resume', { bidDocumentRules: { separate: true, economicAnnex: 4, pageLimit: 1 } })).status, 200);
    const batch = await claimNext('generate-batch');
    const draft = await post(`/api/runner/jobs/${batch.job.id}/technical-batch/drafts/${chapterId}`, { lease: batch.lease, content: 'Texto técnico de prueba.' }, agent);
    assert.equal(draft.status, 201, await draft.clone().text());
    await complete(batch, { generatedCount: 1 });

    const word1 = await claimNext('export-word');
    assert.equal(word1.job.payload.pageLimit, 1);
    await complete(word1, { message: 'La memoria técnica tiene 13 páginas y el pliego permite 1.' }, 'failed');
    for (let i = 0; i < 4; i++) {
      assert.equal((await claim()).job, null);
      if ((await state()).status === 'blocked') break;
    }
    const blocked1 = await state();
    assert.equal(blocked1.status, 'blocked');
    assert.equal(blocked1.stage, 'word');
    assert.equal(blocked1.reason, 'word_page_limit_exceeded');

    for (const invalid of [0, 501, '20', 1.5]) {
      assert.equal((await command('resume', { pageLimit: invalid })).status, 400);
    }

    assert.equal((await command('resume', { pageLimit: 25 })).status, 200);
    const word2 = await claimNext('export-word');
    assert.equal(word2.job.payload.bidDocument, 'technical');
    assert.equal(word2.job.payload.pageLimit, 25);
    await complete(word2, { message: 'The technical proposal has 30 pages and the tender allows 25.' }, 'failed');
    for (let i = 0; i < 4; i++) {
      assert.equal((await claim()).job, null);
      if ((await state()).status === 'blocked') break;
    }
    assert.equal((await state()).reason, 'word_page_limit_exceeded');

    assert.equal((await command('resume', { pageLimit: null })).status, 200);
    const word3 = await claimNext('export-word');
    assert.equal(word3.job.payload.bidDocument, 'technical');
    assert.equal(word3.job.payload.pageLimit, undefined);

    const upload = await req(`/api/runner/jobs/${word3.job.id}/artifact`, {
      method: 'POST',
      headers: {
        ...agent,
        'x-savia-lease': word3.lease,
        'content-type': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      body: new Uint8Array([80, 75, 3, 4]),
    });
    assert.equal(upload.status, 200, await upload.clone().text());
    const { artifact } = await upload.json();
    await complete(word3, { artifactId: artifact.id, bidDocument: 'technical' });

    const economicJob = await claimNext('export-word');
    assert.equal(economicJob.job.payload.bidDocument, 'economic');
    await complete(economicJob, { message: 'No se pudo localizar el anexo oficial de la oferta económica en los PDF seleccionados.' }, 'failed');
    for (let i = 0; i < 4; i++) {
      assert.equal((await claim()).job, null);
      if ((await state()).status === 'blocked') break;
    }
    const blockedEconomic = await state();
    assert.equal(blockedEconomic.status, 'blocked');
    assert.equal(blockedEconomic.stage, 'economic');
    assert.equal(blockedEconomic.reason, 'task_failed');

    assert.equal((await command('resume', { bidDocumentRules: { separate: false } })).status, 200);
    for (let i = 0; i < 4; i++) {
      assert.equal((await claim()).job, null);
      if ((await state()).status === 'ready') break;
    }
    const ready = await state();
    assert.equal(ready.status, 'ready');
    assert.equal(ready.wordId, word3.job.id);
    assert.equal(ready.economicId, undefined);
  } finally {
    await worker.dispose();
  }
});

test('prepara y entrega los tres sobres en España aunque el PCAP no indique un número de anexo económico', async () => {
  const {worker,state,claim,claimNext,complete,req,post,agent,chapterId,path,cookie} = await createDraftEnv({market:'ES'});
  const upload = async ({job,lease}, contentType, bytes) => {
    const response = await req(`/api/runner/jobs/${job.id}/artifact`, {method:'POST',headers:{...agent,'x-savia-lease':lease,'content-type':contentType},body:bytes});
    assert.equal(response.status,200,await response.clone().text());
    return (await response.json()).artifact.id;
  };
  try {
    const plan = await (await req(`${path}/technical-plan`,{headers:{cookie}})).json();
    assert.equal(plan.spainEnvelopes,true);
    const batch = await claimNext('generate-batch');
    assert.equal(batch.job.payload.technicalOnly,true);
    await post(`/api/runner/jobs/${batch.job.id}/technical-batch/drafts/${chapterId}`, {lease:batch.lease,content:'Método de ejecución.'},agent);
    await complete(batch,{generatedCount:1});

    const word = await claimNext('export-word');
    assert.equal(word.job.payload.pageLimit,12);
    const zipHeader = new Uint8Array([80,75,3,4]);
    const document = await upload(word,'application/vnd.openxmlformats-officedocument.wordprocessingml.document',zipHeader);
    await complete(word,{artifactId:document,bidDocument:'technical',pageCount:2});

    const envelopes = await claimNext('export-envelopes');
    assert.equal(envelopes.job.payload.draftBatchId,batch.job.id);
    assert.equal(envelopes.job.payload.sourceWordId,word.job.id);
    assert.equal(envelopes.job.payload.pageLimit,12);
    assert.equal(envelopes.job.payload.format.font,'Arial');
    const context = await post(`/api/runner/jobs/${envelopes.job.id}/plan-context`,{lease:envelopes.lease},agent);
    assert.equal(context.status,200,await context.clone().text());
    assert.equal((await context.json()).outline[0].content,'Método de ejecución.');
    const source = await post(`/api/runner/jobs/${envelopes.job.id}/files/${encodeURIComponent(`word-draft:${word.job.id}`)}`,{lease:envelopes.lease},agent);
    assert.equal(source.status,200,await source.clone().text());
    assert.deepEqual(new Uint8Array(await source.arrayBuffer()),zipHeader);
    const archive = await upload(envelopes,'application/zip',zipHeader);
    await complete(envelopes,{artifactId:archive,pageCount:2});
    assert.equal((await claim()).job,null);
    assert.equal((await state()).envelopeId,envelopes.job.id);
    assert.equal((await state()).status,'ready');
    assert.equal((await state()).economicId,undefined);
    const artifact = await req(`${path}/jobs/${envelopes.job.id}/artifact`,{headers:{cookie}});
    assert.equal(artifact.headers.get('content-type'),'application/zip');
    assert.match(artifact.headers.get('content-disposition'),/sobres-licitacion-es\.zip/);
    assert.deepEqual(new Uint8Array(await artifact.arrayBuffer()),zipHeader);

    const wordPath=`${path}/jobs/${word.job.id}/artifact`;
    const edited = await req(wordPath,{method:'PUT',headers:{cookie,origin:'http://localhost','if-match':'"0"'},body:new Uint8Array([80,75,3,4,5])});
    assert.equal(edited.status,200,await edited.clone().text());
    assert.equal((await state()).envelopeId,undefined);
    assert.equal((await state()).envelopeStale,true);
    assert.equal((await req(`${path}/jobs/${envelopes.job.id}/artifact`,{headers:{cookie}})).status,409);

    const planVersion = envelopes.job.payload.planVersion;
    const regenerated = await post(`${path}/jobs`,{kind:'technical-plan.export-envelopes',payload:{planVersion,language:'es'}},{cookie,'idempotency-key':crypto.randomUUID()});
    assert.equal(regenerated.status,201,await regenerated.clone().text());
    assert.equal((await regenerated.json()).job.payload.sourceWordRevision,1);
    const update = await claimNext('export-envelopes');
    const updatedArtifact = await upload(update,'application/zip',zipHeader);
    await complete(update,{artifactId:updatedArtifact,pageCount:2});
    assert.equal((await state()).envelopeId,update.job.id);
    const savedOffer = await req(`${path}/economic-offer`,{method:'PUT',headers:{cookie,origin:'http://localhost','content-type':'application/json'},body:JSON.stringify({version:0,draft:{currency:'EUR',budget:'',items:[]}})});
    assert.equal(savedOffer.status,200,await savedOffer.clone().text());
    assert.equal((await state()).envelopeStale,true);
    assert.equal((await req(`${path}/jobs/${update.job.id}/artifact`,{headers:{cookie}})).status,409);
    const manual = await post(`${path}/jobs`,{kind:'technical-plan.export-envelopes',payload:{planVersion,language:'es',includeUnclassified:true}},{cookie,'idempotency-key':crypto.randomUUID()});
    assert.equal(manual.status,201,await manual.clone().text());
    const manualJob = (await manual.json()).job;
    assert.equal(manualJob.payload.includeUnclassified,true);
    assert.equal(manualJob.payload.pageLimit,12);
    assert.equal(manualJob.payload.sourceWordId,undefined);

    const create = async body => (await (await post('/api/projects',body,{cookie})).json()).project;
    const colombia = await create({title:'Proyecto colombiano',market:'CO'});
    const frenchTender = mapTedNoticeToProcess({'publication-number':'312624-2026','title-proc':{fra:'Projet français'},'buyer-country':['FRA'],'place-of-performance-country-lot':['ESP']});
    const ted = await (await post('/api/projects/from-secop',{process:frenchTender},{cookie})).json();
    for (const project of [colombia,ted.project]) {
      const other = `/api/projects/${project.id}`;
      const otherPlan = await (await req(`${other}/technical-plan`,{headers:{cookie}})).json();
      assert.equal(otherPlan.spainEnvelopes,undefined);
      const rejected = await post(`${other}/jobs`,{kind:'technical-plan.export-envelopes',payload:{planVersion:0,language:'es'}},{cookie,'idempotency-key':crypto.randomUUID()});
      assert.equal(rejected.status,400);
      assert.equal((await rejected.json()).error,'spanish_project_required');
    }
  } finally {
    await worker.dispose();
  }
});
