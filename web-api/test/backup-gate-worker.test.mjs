import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import {captureSnapshot} from '../../infra/web/cloud_backup.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
test('the real Worker lets reads and idle runner polls through a backup lock and blocks writes',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'savia-backup-gate-'));let mf;
  try{
    execFileSync('pnpm',['exec','wrangler','deploy','--dry-run','--config','wrangler.web.template.jsonc','--outdir',dir],{cwd:root,stdio:'pipe',env:{...process.env,CLOUDFLARE_SEND_METRICS:'false'}});
    mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:await readFile(join(dir,'index.js'),'utf8'),compatibilityDate:'2026-10-30',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'gate-test'},r2Buckets:['FILES'],durableObjects:{BACKUP_GATE:'BackupGate',PREVIEW_WAKE:'PreviewWake'},bindings:{BACKUP_GATE_ENABLED:'true',BACKUP_CONTROL_TOKEN:'secret',BETTER_AUTH_SECRET:'0123456789abcdefghijklmnopqrstuvwxyz',BETTER_AUTH_URL:'http://localhost',AUTH_ALLOW_REGISTRATION:'true'}}));
    const db=await mf.getD1Database('DB');
    for(const file of (await readdir(join(root,'migrations'))).filter(x=>x.endsWith('.sql')).sort())
      for(const sql of (await readFile(join(root,'migrations',file),'utf8')).split(';').map(x=>x.trim()).filter(Boolean))await db.prepare(sql).run();
    const control=action=>mf.dispatchFetch('http://localhost/api/_backup/'+action,{method:'POST',headers:{authorization:'Bearer secret','content-type':'application/json'},body:JSON.stringify({nonce:'test'})});
    const post=(path,data,headers={})=>mf.dispatchFetch('http://localhost'+path,{
      method:'POST',headers:{'content-type':'application/json',origin:'http://localhost',...headers},body:JSON.stringify(data),
    });
    const signup=email=>post('/api/auth/sign-up/email',{name:'Backup Test',email,password:'password-for-test'});
    assert.equal((await signup('runner@example.com')).status,200);
    const owner=await db.prepare('SELECT id FROM "user" WHERE email=?').bind('runner@example.com').first('id');
    const token='1'.repeat(64);
    const digest=Buffer.from(await crypto.subtle.digest('SHA-256',Buffer.from(token))).toString('hex');
    const now=new Date().toISOString();
    const lastSeen=new Date(Date.now()-45_000).toISOString();
    await db.prepare('INSERT INTO runners(id,owner_id,name,token_hash,created_at,last_seen_at,supports_concurrency) VALUES(?,?,?,?,?,?,1)')
      .bind('runner',owner,'Runner',digest,now,lastSeen).run();
    const auth={authorization:'Bearer '+token};
    assert.equal((await control('lock')).status,200);
    assert.equal((await(await control('status')).json()).active,0);
    assert.equal((await mf.dispatchFetch('http://localhost/api/me')).status,401);
    assert.equal((await signup('blocked@example.com')).status,503);
    assert.equal((await post('/api/runners/heartbeat',{supportsConcurrency:true},auth)).status,200);
    const idle=await post('/api/runner/jobs/claim',{kinds:['word-format.preview'],supportsConcurrency:true},auth);
    assert.equal(idle.status,200);
    assert.equal((await idle.json()).job,null);
    assert.equal(await db.prepare('SELECT last_seen_at FROM runners WHERE id=?').bind('runner').first('last_seen_at'),lastSeen);
    assert.equal((await control('unlock')).status,200);
    await db.prepare("INSERT INTO account_jobs(id,owner_id,kind,client_request_id,payload_json,state,created_at,updated_at) VALUES(?,?,?,?,?,'queued',?,?)")
      .bind('local-job',owner,'word-format.preview','local-job','{"localRunner":true}',now,now).run();
    const claim=(localModel)=>post('/api/runner/jobs/claim',{kinds:['word-format.preview'],supportsConcurrency:true,localModel},auth);
    assert.equal((await control('lock')).status,200);
    const incompatible=await claim(false);
    assert.equal(incompatible.status,200);
    assert.equal((await incompatible.json()).job,null);
    assert.equal((await claim(true)).status,503);
    assert.equal((await control('unlock')).status,200);
    const claimed=await claim(true);
    assert.equal(claimed.status,200);
    assert.equal((await claimed.json()).job.id,'local-job');
    const stale=new Date(Date.now()-75_000).toISOString();
    await db.prepare('UPDATE runners SET last_seen_at=? WHERE id=?').bind(stale,'runner').run();
    assert.equal((await post('/api/runners/heartbeat',{supportsConcurrency:true},auth)).status,200);
    assert.ok(await db.prepare('SELECT last_seen_at FROM runners WHERE id=?').bind('runner').first('last_seen_at') > lastSeen);
    assert.equal((await signup('blocked@example.com')).status,200);
  }finally{await mf?.dispose();await rm(dir,{recursive:true,force:true});}
});

test('the real Durable Object drains D1 and R2 writes before capture',async()=>{
  const gateSource=await readFile(join(root,'src/backup-gate.js'),'utf8');
  const storageSource=await readFile(join(root,'src/backup-storage.js'),'utf8');
  const script=storageSource+gateSource.replace("import { guardBackupStorage } from './backup-storage.js';",'')+`
    export default {fetch(request,env){return withBackupGate(request,env,async({DB,FILES,TEST_WRITE})=>{
      if(new URL(request.url).pathname==='/read')return Response.json(await DB.prepare('SELECT value FROM snapshot').first());
      await DB.prepare('INSERT INTO snapshot VALUES (?)').bind('before snapshot').run();
      await TEST_WRITE.fetch('http://test/write');
      await FILES.put('artifact','matching data');
      return new Response('done');
    });}};
  `;
  const {promise:started,resolve:markStarted}=Promise.withResolvers();
  const {promise:resume,resolve:finishWrite}=Promise.withResolvers();
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,script,compatibilityDate:'2026-10-30',d1Databases:{DB:'capture'},r2Buckets:['FILES'],
    durableObjects:{BACKUP_GATE:'BackupGate'},bindings:{BACKUP_GATE_ENABLED:'true',BACKUP_CONTROL_TOKEN:'secret'},
    serviceBindings:{TEST_WRITE:async()=>{markStarted();await resume;return new Response();}},
  }));
  try{
    const db=await mf.getD1Database('DB');
    const files=await mf.getR2Bucket('FILES');
    await db.prepare('CREATE TABLE snapshot(value TEXT NOT NULL)').run();
    const control=async action=>{
      const response=await mf.dispatchFetch('http://localhost/api/_backup/'+action,{method:'POST',headers:{authorization:'Bearer secret','content-type':'application/json'},body:JSON.stringify({nonce:'test'})});
      assert.equal(response.status,200);
      return response.json();
    };
    const pending=mf.dispatchFetch('http://localhost/write');
    await started;
    const manifest=await captureSnapshot({
      gate:{
        async lock(){assert.equal((await control('lock')).active,1);},
        status:()=>control('status'),
        unlock:()=>control('unlock'),
      },
      wait:async()=>{
        assert.equal((await mf.dispatchFetch('http://localhost/read')).status,200);
        assert.equal((await mf.dispatchFetch('http://localhost/write')).status,503);
        finishWrite();
        assert.equal((await pending).status,200);
      },
      exportDatabase:async()=>await db.prepare('SELECT value FROM snapshot').first(),
      copyObjects:async()=>({artifact:await (await files.get('artifact')).text()}),
      saveManifest:async()=>{},
    });
    assert.deepEqual(manifest,{database:{value:'before snapshot'},artifact:'matching data'});
    assert.equal((await control('status')).locked,false);
  }finally{finishWrite();await mf.dispose();}
});
