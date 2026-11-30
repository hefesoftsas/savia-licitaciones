import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';

import * as placspPortal from '../src/placsp-portal.js';
import * as placspSearch from '../src/placsp-search.js';

const require = createRequire(import.meta.url);
const placsp = require('../../client/electron/services/placspService.cjs');
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const SAMPLE_ATOM = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom"
      xmlns:cbc="urn:dgpe:names:draft:codice:schema:xsd:CommonBasicComponents-2"
      xmlns:cac="urn:dgpe:names:draft:codice:schema:xsd:CommonAggregateComponents-2"
      xmlns:cbc-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonBasicComponents-2"
      xmlns:cac-place-ext="urn:dgpe:names:draft:codice-place-ext:schema:xsd:CommonAggregateComponents-2">
  <updated>2026-11-15T10:00:00.000+01:00</updated>
  <link rel="next" href="https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/page2.atom"/>
  <entry>
    <id>https://contrataciondelsectorpublico.gob.es/sindicacion/licitacionesPerfilContratante/123456</id>
    <title>Servicios de desarrollo de software y mantenimiento</title>
    <updated>2026-11-15T09:30:00+01:00</updated>
    <link rel="alternate" href="https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=ABC123"/>
    <cac-place-ext:ContractFolderStatus>
      <cbc:ContractFolderID>EXP-2026-001</cbc:ContractFolderID>
      <cbc-place-ext:ContractFolderStatusCode>PUB</cbc-place-ext:ContractFolderStatusCode>
      <cac-place-ext:LocatedContractingParty>
        <cac:Party>
          <cac:PartyIdentification><cbc:ID schemeName="NIF">Q2800001A</cbc:ID></cac:PartyIdentification>
          <cac:PartyName><cbc:Name>Ministerio de Transformación Digital</cbc:Name></cac:PartyName>
        </cac:Party>
      </cac-place-ext:LocatedContractingParty>
      <cac:ProcurementProject>
        <cbc:Name>Servicios de desarrollo de software y mantenimiento</cbc:Name>
        <cbc:TypeCode>2</cbc:TypeCode>
        <cac:BudgetAmount>
          <cbc:TaxExclusiveAmount currencyID="EUR">250000.50</cbc:TaxExclusiveAmount>
        </cac:BudgetAmount>
        <cac:RequiredCommodityClassification>
          <cbc:ItemClassificationCode>72200000</cbc:ItemClassificationCode>
        </cac:RequiredCommodityClassification>
        <cac:RealizedLocation>
          <cbc:CountrySubentity>Comunidad de Madrid</cbc:CountrySubentity>
          <cac:Address><cbc:CityName>Madrid</cbc:CityName></cac:Address>
        </cac:RealizedLocation>
      </cac:ProcurementProject>
      <cac:TenderingProcess>
        <cbc:ProcedureCode>1</cbc:ProcedureCode>
        <cac:TenderSubmissionDeadlinePeriod>
          <cbc:EndDate>2026-12-20</cbc:EndDate>
          <cbc:EndTime>14:00:00</cbc:EndTime>
        </cac:TenderSubmissionDeadlinePeriod>
      </cac:TenderingProcess>
      <cac:LegalDocumentReference>
        <cbc:ID>PCAP-2026.pdf</cbc:ID>
        <cac:Attachment><cac:ExternalReference><cbc:URI>https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=PCAP1</cbc:URI></cac:ExternalReference></cac:Attachment>
      </cac:LegalDocumentReference>
      <cac:TechnicalDocumentReference>
        <cbc:ID>PPT-2026.pdf</cbc:ID>
        <cac:Attachment><cac:ExternalReference><cbc:URI>https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=PPT1</cbc:URI></cac:ExternalReference></cac:Attachment>
      </cac:TechnicalDocumentReference>
    </cac-place-ext:ContractFolderStatus>
  </entry>
</feed>`;

test('placspService parsea Atom/CODICE y valida URLs oficiales', () => {
  const parsed = placsp.parseAtomFeed(SAMPLE_ATOM);
  assert.equal(parsed.nextUrl, 'https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/page2.atom');
  assert.equal(parsed.entries.length, 1);
  const item = parsed.entries[0];
  assert.equal(item.source, 'placsp');
  assert.equal(item.country, 'ES');
  assert.equal(item.reference, 'EXP-2026-001');
  assert.equal(item.status, 'Publicado');
  assert.equal(item.statusCode, 'PUB');
  assert.equal(item.entity, 'Ministerio de Transformación Digital');
  assert.equal(item.entityId, 'Q2800001A');
  assert.equal(item.value, 250000.5);
  assert.equal(item.currency, 'EUR');
  assert.equal(item.currencyVerified, true);
  assert.equal(item.classificationCode, '72200000');
  assert.deepEqual(item.cpvCodes, ['72200000']);
  assert.equal(item.territory, 'Comunidad de Madrid');
  assert.equal(item.department, 'Comunidad de Madrid');
  assert.equal(item.city, 'Madrid');
  assert.equal(item.deadline, '2026-12-20T14:00:00');
  assert.equal(item.deadlineVerified, true);
  assert.equal(item.modality, 'Abierto · Servicios');
  assert.equal(item.documents.length, 2);
  assert.equal(item.documents[0].docType, 'PCAP');
  assert.equal(item.documents[1].docType, 'PPT');

  assert.equal(placsp.validatePlacspUrl('https://evil.example/a.pdf'), '');
  assert.equal(placsp.validatePlacspUrl('http://contrataciondelestado.es/a.pdf'), '');
  assert.ok(placsp.validatePlacspUrl('https://contrataciondelestado.es/a.pdf'));
});

test('web-api sincroniza PLACSP en D1, busca por CPV/territorio e importa pliegos', async () => {
  const build = await mkdtemp(join(tmpdir(), 'savia-placsp-test-'));
  let worker;
  try {
    execFileSync('pnpm', ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', build], {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, CLOUDFLARE_SEND_METRICS: 'false' },
    });
    let boePortalStatus = 'Publicada';
    const floodNotices = [
      ['BOE-B-2099-1', 'QA-BOE', 'Defensa contra inundaciones'],
      ['BOE-B-2099-2', '22706.26.021', 'Defensa contra inundaciones del arroyo de Letur'],
      ['BOE-B-2099-3', 'FP.499.079/2111', 'Protección contra inundaciones de Cogullada'],
      ['BOE-B-2099-4', 'FP.499.079/0611', 'Control de las obras de protección contra inundaciones de Cogullada'],
    ];
    let useLicit = false;
    let atomRequests = 0;
    let pscpTerritoriesAvailable = false;
    const duplicatePscpUrl = 'https://contractaciopublica.cat/ca/detall-publicacio/test/123';
    const licitRows = [
      ['22706.26.021', 'Defensa contra inundaciones del arroyo de Letur', '2099-11-30'],
      ['FP.499.079/2111', 'Protección contra inundaciones de Cogullada', '2099-12-01'],
      ['FP.499.079/0611', 'Control de obras contra inundaciones de Cogullada', '2099-12-02'],
      ['QA-VENCIDA', 'Defensa contra inundaciones vencida', '2000-01-01'],
      ['QA-VENCIDA-HOY', 'Defensa contra inundaciones vencida hoy', placsp.placspDeadlineCutoff().slice(0, 10)],
    ].map(([expediente, titulo, fecha_limite], index) => ({
      id: '00000000-0000-0000-0000-00000000000' + index, expediente, titulo, fecha_limite,
      estado: 'EN PLAZO', fecha_publicacion: '2026-11-15', organo: 'Confederación',
      url_place: 'https://contrataciondelestado.es/wps/poc?idEvl=licit-cog',
    }));
    let terrassaDownloadUnavailable = true;
    const outboundService = async request => {
      const url = new URL(request.url);
      if (url.hostname === 'api.licit.es') {
        if (!useLicit) return new Response(null, {status:503});
        if (url.pathname.startsWith('/v1/licitacion/')) {
          return Response.json({...licitRows.at(-1), hora_limite:'00:00:00'});
        }
        const {q, filtros, cursor} = await request.json();
        if (q === 'QA PAGINACION LICIT') {
          const ids = cursor ? [1] : Array.from({length:40}, (_, index)=>index+10);
          return Response.json({
            resultados:ids.map(id=>({...licitRows[0], id:'10000000-0000-0000-0000-' + String(id).padStart(12,'0'),
              expediente:'QA-PAGINA-' + id, titulo:'QA PAGINACION LICIT ' + id})),
            cursor_siguiente:cursor ? null : 'page-two',
          });
        }
        if (q === 'QA estado proveedor') {
          if (filtros.estado) return Response.json({detail:'Error interno'}, {status:500});
          return Response.json({resultados:[
            licitRows[0],
            licitRows.find(row => row.expediente === 'QA-VENCIDA'),
            {...licitRows[1], estado:'Adjudicada'},
          ]});
        }
        assert.deepEqual(filtros.estado, ['EN PLAZO']);
        if (q === 'saneamiento') return Response.json({resultados:[{
          ...licitRows[0], id:'00000000-0000-0000-0000-000000000005',
          expediente:'QA-PSCP-OVERLAP', titulo:'Saneamiento municipal', url_place:duplicatePscpUrl,
        }]});
        return Response.json({resultados:licitRows.filter(row => row.titulo.toLowerCase().includes(q.toLowerCase()))});
      }
      if (url.hostname === 'contrataciondelsectorpublico.gob.es') {
        if (url.pathname.endsWith('.atom')) atomRequests++;
        if (url.pathname.endsWith('page2.atom')) {
          return new Response('<feed xmlns="http://www.w3.org/2005/Atom"></feed>', { headers: { 'content-type': 'application/atom+xml' } });
        }
        return new Response(SAMPLE_ATOM, { headers: { 'content-type': 'application/atom+xml' } });
      }
      if (url.hostname === 'www.boe.es') {
        if (url.pathname.includes('/sumario/')) {
          return Response.json({data:{sumario:{diario:[{seccion:[{codigo:'5A',departamento:[{item:floodNotices.map(([identificador, reference, title]) => ({
            identificador, titulo: `Anuncio de licitación de: Confederación. Objeto: ${title}. Expediente: ${reference}.`,
          }))}]}]}]}}});
        }
        const id = url.searchParams.get('id');
        return new Response(`<documento><p>https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=${id}</p>`
          + '<dt>19. Plazo para la recepción de ofertas:</dt><dd>Hasta las 12:00 horas del 1 de enero de 2099.</dd></documento>');
      }
      const notice = url.pathname === '/wps/poc' && floodNotices.find(([id]) => id === url.searchParams.get('idEvl'));
      if (notice) {
        const [, reference, title] = notice;
        const status = reference === 'QA-BOE' ? boePortalStatus : 'Publicada';
        if (!status) return new Response('', {status:503});
        return new Response(`<span id="app:form1:text_Expediente">${reference}</span>`
          + `<span id="app:form1:text_ObjetoContrato">${title}</span>`
          + `<span id="app:form1:text_Estado">${status}</span>`
          + '<span id="app:form1:text_FechaPresentacionOfertaConHora">02/01/2099 14:00</span>'
          + '<span id="app:form1:text_OC_con">Confederación</span>');
      }
      if (url.pathname === '/wps/poc' && url.searchParams.get('idEvl') === 'licit-cog') {
        return new Response('<table id="myTablaDetalleVISUOE"><tr><td>03/11/2026</td><td>Rectificaci&#243;n de Pliego</td>'
          + '<td><a href="https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=COG-PCAP">'
          + '<img alt="Documento pdf"></a><a href="https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=COG-XML">'
          + '<img alt="Documento xml"></a></td></tr></table>');
      }
      if (url.searchParams.get('DocumentIdParam') === 'COG-XML') {
        assert.match(request.headers.get('accept'), /application\/xml/);
        return new Response('<CallForTenders><cac:LegalDocumentReference><cbc:ID>PCAP Cogullada.pdf</cbc:ID>'
          + '<cac:Attachment><cac:ExternalReference><cbc:URI>https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=COG-ATTACHMENT</cbc:URI>'
          + '</cac:ExternalReference></cac:Attachment></cac:LegalDocumentReference></CallForTenders>', {headers:{'content-type':'application/xml'}});
      }
      if (url.hostname === 'contractaciopublica.cat' && url.pathname === '/qa-terrassa.json') {
        return Response.json({publicacio:{dadesPublicacio:{plecsDeClausulesAdministratives:{ca:[
          {id:302782745, hash:'official-hash', titol:'PCAP Terrassa.pdf'},
        ]}}}});
      }
      if (url.hostname === 'contractaciopublica.cat' && url.pathname === '/portal-api/descarrega-document/302782745/official-hash') {
        if (terrassaDownloadUnavailable) return new Response('<html>Temporalmente no disponible</html>', {
          headers:{'content-type':'text/html'},
        });
        return new Response('%PDF-1.4 Terrassa', {headers:{'content-type':'application/pdf'}});
      }
      if (url.hostname === 'analisi.transparenciacatalunya.cat') {
        const where = url.searchParams.get('$where') || '';
        if (url.searchParams.get('$group') === 'lloc_execucio,codi_nuts') {
          if (!pscpTerritoriesAvailable) return new Response(null, {status:503});
          return Response.json([
            {lloc_execucio:'Terrassa',codi_nuts:'ES511'},
            {lloc_execucio:'Estats Units, els',codi_nuts:'US'},
            {lloc_execucio:'Praha',codi_nuts:'CZ010'},
          ]);
        }
        if (where === "id_intern='a772d77f-07cd-4827-8745-919be611b2e0'") {
          return Response.json([{url_json_licitacio:{url:'https://contractaciopublica.cat/qa-terrassa.json'}}]);
        }
        if (where.includes('SANEAMIENTO')) return Response.json(['0', '1'].map(lot => ({
          id_intern:'qa-overlap_' + lot, codi_expedient:'QA-PSCP-OVERLAP',
          denominacio:'Saneamiento municipal', enllac_publicacio:duplicatePscpUrl,
          fase_publicacio:'Anunci de licitació', termini_presentacio_ofertes:'2099-11-30T14:00:00',
        })));
        if (where.includes('INUNDACIONS')) {
          return Response.json([{id_intern:'qa-flood', denominacio:'QA Torrent', objecte_contracte:'Prevenció d’inundacions',
            fase_publicacio:'Anunci de licitació', termini_presentacio_ofertes:'2099-01-01T12:00:00'}]);
        }
        if (where.includes('QA PAGINATION')) {
          const offset = Number(url.searchParams.get('$offset') || 0);
          return Response.json(Array.from({length:22}, (_, i) => ({
            id_intern: `qa-page-${String(i+1).padStart(2,'0')}`,
            denominacio: `Anuncio de prueba ${i+1}`,
            objecte_contracte: 'QA pagination',
            data_publicacio_anunci: `2099-01-${String(28-i).padStart(2,'0')}T12:00:00`,
          })).slice(offset, offset + Number(url.searchParams.get('$limit'))));
        }
        return Response.json(where.includes('QA PSCP CATALOG') ? [{id_intern:'qa-catalog', denominacio:'QA PSCP catalog'}] : []);
      }
      if (url.hostname === 'contrataciondelestado.es') {
        return new Response('%PDF-1.4 pliego', { headers: { 'content-type': 'application/pdf' } });
      }
      return new Response('Not found', { status: 404 });
    };
    const options = convertV4MiniflareOptions({
      modules: true,
      script: await readFile(join(build, 'index.js'), 'utf8'),
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      d1Databases: { DB: 'placsp-test' },
      r2Buckets: ['FILES'],
      bindings: {
        AUTH_ALLOW_REGISTRATION: 'true',
        BETTER_AUTH_SECRET: 'test-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
        BETTER_AUTH_URL: 'http://localhost',
      },
      outboundService,
    });
    worker = new Miniflare(options);
    const db = await worker.getD1Database('DB');
    for (const file of (await readdir(join(root, 'migrations'))).filter(x => x.endsWith('.sql')).sort()) {
      for (const sql of (await readFile(join(root, 'migrations', file), 'utf8')).split(';').map(x => x.trim()).filter(Boolean)) {
        await db.prepare(sql).run();
      }
    }
    const req = (path, opts = {}) => worker.dispatchFetch(`http://localhost${path}`, opts);
    const post = (path, body, cookie) => req(path, {
      method: 'POST',
      headers: { origin: 'http://localhost', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
    const signup = await post('/api/auth/sign-up/email', { name: 'ana', email: 'ana@example.es', password: 'password-123456' });
    assert.equal(signup.status, 200);
    const cookie = signup.headers.get('set-cookie').split(';')[0];

    const syncRes = await post('/api/secop/placsp/sync', {}, cookie);
    assert.equal(syncRes.status, 200, await syncRes.clone().text());
    assert.equal((await syncRes.json()).count, 1);

    for (const [id, code, deadline, phase] of [
      ['qa-open', 'PUB', '2099-01-01T09:00:00'],
      ['qa-expired', 'PUB', '2000-01-01T09:00:00'],
      ['qa-resolved', 'RES', '2099-01-01T09:00:00'],
      ['qa-unverified', 'PUB', ''],
      ['pscp:qa-resolved', 'PUB', '2099-01-01T09:00:00', 'Adjudicació'],
    ]) {
      await db.prepare('INSERT INTO placsp_tenders (id, title, status_code, deadline, status, synced_at) VALUES (?, ?, ?, ?, ?, ?)')
        .bind(id, 'QA open bids', code, deadline, phase || '', Date.now()).run();
    }
    const openBids = await post('/api/secop/search', {dataset:'placsp', keyword:'QA open bids', openOnly:true}, cookie);
    assert.equal(openBids.status, 200);
    assert.deepEqual((await openBids.json()).data.items.map(item=>item.id), ['qa-open']);
    const allBids = await post('/api/secop/search', {dataset:'placsp', keyword:'QA open bids', openOnly:false}, cookie);
    assert.equal((await allBids.json()).data.items.length, 5);

    const pscpDocs = [{id:'PCAP-99',name:'PCAP.pdf',extension:'pdf',url:'https://contrataciondelestado.es/pcap.pdf'}];
    await db.prepare('INSERT INTO placsp_tenders (id, title, documents_json, synced_at) VALUES (?, ?, ?, ?)')
      .bind('pscp:qa-catalog', 'QA PSCP catalog', JSON.stringify(pscpDocs), Date.now()).run();
    const pscpRefresh = await post('/api/secop/search', {dataset:'placsp', keyword:'QA PSCP catalog'}, cookie);
    assert.equal(pscpRefresh.status, 200);
    const retained = await req('/api/secop/documents?source=placsp&id=pscp%3Aqa-catalog', {headers:{cookie}});
    assert.deepEqual((await retained.json()).data.items.map(item=>item.id), ['PCAP-99']);
    await db.prepare('DELETE FROM placsp_tenders WHERE id = ?').bind('pscp:qa-catalog').run();

    await db.prepare('INSERT INTO placsp_tenders (id, title, publication_date, synced_at) VALUES (?, ?, ?, ?)')
      .bind('qa-page-atom', 'QA pagination Atom', '2099-01-01', Date.now()).run();
    const pagination = async offset => (await (await post('/api/secop/search', {
      dataset:'placsp', keyword:'QA pagination', offset,
    }, cookie)).json()).data;
    const firstPage = await pagination(0);
    assert.equal(firstPage.items[0].id, 'pscp:qa-page-01');
    assert.equal(firstPage.truncated, true);
    const secondPage = await pagination(20);
    assert.deepEqual(secondPage.items.map(item=>item.id), ['pscp:qa-page-21','pscp:qa-page-22','qa-page-atom']);
    assert.equal(secondPage.truncated, false);
    await db.prepare("DELETE FROM placsp_tenders WHERE id LIKE 'qa-page-%' OR id LIKE 'pscp:qa-page-%'").run();

    const unavailable = await post('/api/secop/search', {
      dataset:'placsp', keyword:'QA fuente no disponible', openOnly:true,
    }, cookie);
    assert.equal(unavailable.status, 502);
    assert.match((await unavailable.json()).message, /licit\.es/);
    const floodSearch = await post('/api/secop/search', {dataset:'placsp',keyword:'inundaciones',openOnly:true}, cookie);
    assert.equal(floodSearch.status, 200);
    const fallbackFlood = (await floodSearch.json()).data;
    assert.equal(fallbackFlood.partial, true);
    const floodItems = fallbackFlood.items;
    assert.ok(floodItems.some(item=>item.id==='pscp:qa-flood'));
    assert.ok(floodItems.some(item=>item.reference==='QA-BOE' && item.deadline==='2099-01-02T14:00:00'));
    for (const [keyword, expected] of [
      ['Letur', ['22706.26.021']],
      ['Cogullada', ['FP.499.079/0611', 'FP.499.079/2111']],
    ]) {
      assert.deepEqual(floodItems.filter(item => item.title.includes(keyword)).map(item => item.reference).sort(), expected);
      const targetedSearch = await post('/api/secop/search', {dataset:'placsp',keyword,openOnly:true}, cookie);
      assert.equal(targetedSearch.status, 200);
      assert.deepEqual((await targetedSearch.json()).data.items.map(item => item.reference).sort(), expected);
    }
    useLicit = true;
    const genuineEmpty = await post('/api/secop/search', {
      dataset:'placsp', keyword:'QA sin coincidencias', openOnly:true,
    }, cookie);
    assert.equal(genuineEmpty.status, 200);
    assert.deepEqual((await genuineEmpty.json()).data.items, []);
    const paged = offset => post('/api/secop/search', {
      dataset:'placsp', keyword:'QA PAGINACION LICIT', openOnly:true, offset,
    }, cookie).then(response=>response.json()).then(result=>result.data);
    const firstLicitPage = await paged(0);
    const secondLicitPage = await paged(20);
    assert.equal(firstLicitPage.items.length, 20);
    assert.equal(secondLicitPage.items.length, 20);
    assert.equal(new Set([...firstLicitPage.items, ...secondLicitPage.items].map(item=>item.id)).size, 40);
    const finalLicitPage = await paged(40);
    assert.equal(finalLicitPage.items.length, 1);
    assert.equal(finalLicitPage.truncated, false);
    const stateFilterError = await post('/api/secop/search', {
      dataset:'placsp', keyword:'QA estado proveedor', openOnly:true,
    }, cookie);
    assert.equal(stateFilterError.status, 200);
    assert.deepEqual((await stateFilterError.json()).data.items.map(item => item.reference), ['22706.26.021']);
    const priorAtomRequests = atomRequests;
    const overlap = await post('/api/secop/search', {dataset:'placsp',keyword:'saneamiento',openOnly:true}, cookie);
    assert.equal(overlap.status, 200);
    assert.deepEqual((await overlap.json()).data.items.map(({id, deadline}) => ({id, deadline})), [
      {id:'pscp:qa-overlap_0', deadline:'2099-11-30T14:00:00'},
    ]);
    useLicit = false;
    const fallbackOverlap = await post('/api/secop/search', {dataset:'placsp',keyword:'saneamiento',openOnly:true}, cookie);
    assert.equal(fallbackOverlap.status, 200);
    const fallbackOverlapData = (await fallbackOverlap.json()).data;
    assert.equal(fallbackOverlapData.partial, true);
    assert.deepEqual(fallbackOverlapData.items.map(item=>item.id), ['pscp:qa-overlap_0']);
    useLicit = true;

    await db.prepare('DELETE FROM placsp_tenders WHERE reference = ?').bind('QA-PSCP-OVERLAP').run();
    for (const [keyword, expected] of [
      ['inundaciones', ['22706.26.021', 'FP.499.079/0611', 'FP.499.079/2111']],
      ['Letur', ['22706.26.021']],
      ['Cogullada', ['FP.499.079/0611', 'FP.499.079/2111']],
    ]) {
      const response = await post('/api/secop/search', {dataset:'placsp',keyword,openOnly:true,fresh:true}, cookie);
      assert.equal(response.status, 200);
      const items = (await response.json()).data.items;
      assert.deepEqual(items.filter(item => item.id.startsWith('licit:')).map(item => item.reference).sort(), expected);
      assert.ok(!items.some(item => item.reference?.startsWith('QA-VENCIDA')));
      if (keyword === 'inundaciones') assert.ok(items.some(item => item.id === 'pscp:qa-flood'));
    }
    const cogId = 'licit:' + licitRows[2].id;
    const catalog = await req('/api/secop/documents?source=placsp&id=' + encodeURIComponent(cogId), {headers:{cookie}});
    const pliego = (await catalog.json()).data.items.find(item => item.docType === 'PCAP');
    assert.equal(pliego?.name, 'PCAP Cogullada.pdf');
    const cogProject = await post('/api/projects/from-secop', {
      process:{source:'placsp', id:cogId, title:licitRows[2].titulo}, documentIds:[pliego.id],
    }, cookie);
    assert.equal(cogProject.status, 201);
    const {project: cog} = await cogProject.json();
    const importedCog = await post('/api/projects/' + cog.id + '/secop/documents/' + pliego.id + '/import', {}, cookie);
    assert.equal(importedCog.status, 201, await importedCog.clone().text());
    const {file:cogFile} = await importedCog.json();
    const downloaded = await req('/api/projects/' + cog.id + '/files/' + cogFile.id, {headers:{cookie}});
    assert.equal(downloaded.status, 200);
    assert.match(await downloaded.text(), /^%PDF-/);
    const terrassaId = 'licit:507e7c83-81ed-7cb6-84be-73d55d84378e';
    await db.prepare('INSERT INTO placsp_tenders (id, title, reference, url, synced_at) VALUES (?, ?, ?, ?, ?)')
      .bind(terrassaId, 'Saneamiento de Terrassa', 'ECAS 10370/2026',
        'https://contractaciopublica.cat/ca/detall-publicacio/a772d77f-07cd-4827-8745-919be611b2e0/300934689', Date.now()).run();
    const terrassaCatalog = await req('/api/secop/documents?source=placsp&id=' + encodeURIComponent(terrassaId), {headers:{cookie}});
    const [terrassaPcap] = (await terrassaCatalog.json()).data.items;
    assert.equal(terrassaPcap?.name, 'PCAP Terrassa.pdf');
    const terrassaProject = await post('/api/projects/from-secop', {
      process:{source:'placsp', id:terrassaId, title:'Saneamiento de Terrassa'}, documentIds:[terrassaPcap.id],
    }, cookie);
    assert.equal(terrassaProject.status, 201);
    const {project:terrassa} = await terrassaProject.json();
    const terrassaPath = '/api/projects/' + terrassa.id;
    const importPath = terrassaPath + '/secop/imports/' + terrassaPcap.id;
    const importState = async () => (await (await req(terrassaPath + '/secop/imports', {headers:{cookie}})).json()).items[0].state;
    const terrassaFiles = async () => (await (await req(terrassaPath + '/files', {headers:{cookie}})).json()).files;
    assert.equal((await post(importPath, {}, cookie)).status, 502);
    assert.equal(await importState(), 'failed');
    assert.deepEqual(await terrassaFiles(), []);
    terrassaDownloadUnavailable = false;
    const terrassaImport = await post(importPath, {}, cookie);
    assert.equal(terrassaImport.status, 201, await terrassaImport.clone().text());
    assert.equal(await importState(), 'imported');
    assert.equal((await post(importPath, {}, cookie)).status, 200);
    const files = await terrassaFiles();
    assert.equal(files.length, 1);
    const terrassaDownload = await req(terrassaPath + '/files/' + files[0].id, {headers:{cookie}});
    assert.equal(await terrassaDownload.text(), '%PDF-1.4 Terrassa');
    await db.prepare('DELETE FROM placsp_tenders WHERE id = ?').bind(terrassaId).run();
    assert.equal(atomRequests, priorAtomRequests);
    useLicit = false;
    boePortalStatus = null;
    const fallbackSearch = await post('/api/secop/search', {dataset:'placsp',keyword:'inundaciones',openOnly:true,fresh:true}, cookie);
    const fallbackItems = (await fallbackSearch.json()).data.items;
    assert.ok(fallbackItems.some(item=>item.reference==='QA-BOE' && item.deadline==='2099-01-02T14:00:00'));
    boePortalStatus = 'Anulada';
    const closedSearch = await post('/api/secop/search', {dataset:'placsp',keyword:'inundaciones',openOnly:true,fresh:true}, cookie);
    assert.ok(!(await closedSearch.json()).data.items.some(item=>item.reference==='QA-BOE'));
    await db.prepare("DELETE FROM placsp_tenders WHERE id LIKE 'boe:BOE-B-2099-%'").run();
    await db.prepare('DELETE FROM placsp_tenders WHERE id = ?').bind('pscp:qa-flood').run();

    const searchRes = await post('/api/secop/search', {
      dataset: 'placsp',
      keyword: 'software',
      classificationClass: '722000',
      department: 'Comunidad de Madrid',
      minValue: 100000,
    }, cookie);
    assert.equal(searchRes.status, 200, await searchRes.clone().text());
    const searchJson = await searchRes.json();
    assert.equal(searchJson.data.items.length, 1);
    const tender = searchJson.data.items[0];
    assert.equal(tender.source, 'placsp');
    assert.equal(tender.currency, 'EUR');

    const territoryFixtures = [
      ['ted:foreign-territory', 'Francia'],
      ['pscp:foreign-us', 'Estats Units, els'],
      ['pscp:foreign-cz', 'Praha'],
      ['portal:foreign-territory', 'Lisboa'],
      ['pscp:domestic-territory', 'Terrassa'],
      ['portal:domestic-province', 'Sevilla'],
      ['portal:domestic-community', 'Comunidad Foral de Navarra'],
      ['portal:domestic-islands', 'Eivissa y Formentera'],
    ];
    await db.batch(territoryFixtures.map(([id, territory]) =>
      db.prepare('INSERT INTO placsp_tenders (id,title,territory,synced_at) VALUES (?,?,?,?)')
        .bind(id,'Anuncio de prueba',territory,Date.now())));
    const categories = () => req('/api/secop/categories?dataset=placsp&category=department', { headers: { cookie } });
    const fallbackCategories = await categories();
    assert.equal(fallbackCategories.status, 200);
    assert.deepEqual((await fallbackCategories.json()).data, ['Comunidad Foral de Navarra', 'Comunidad de Madrid', 'Eivissa y Formentera', 'Sevilla']);
    pscpTerritoriesAvailable = true;
    const catRes = await categories();
    assert.equal(catRes.status, 200);
    assert.deepEqual((await catRes.json()).data, ['Comunidad Foral de Navarra', 'Comunidad de Madrid', 'Eivissa y Formentera', 'Sevilla', 'Terrassa']);
    await db.batch(territoryFixtures.map(([id]) => db.prepare('DELETE FROM placsp_tenders WHERE id = ?').bind(id)));

    const detailRes = await req(`/api/secop/detail?source=placsp&id=${encodeURIComponent(tender.id)}`, { headers: { cookie } });
    assert.equal(detailRes.status, 200);
    assert.equal((await detailRes.json()).data.reference, 'EXP-2026-001');

    const catalogRes = await req(`/api/secop/documents?source=placsp&id=${encodeURIComponent(tender.id)}`, { headers: { cookie } });
    assert.equal(catalogRes.status, 200);
    const catalogJson = await catalogRes.json();
    assert.equal(catalogJson.data.items.length, 2);
    assert.equal('url' in catalogJson.data.items[0], false);

    const createRes = await post('/api/projects/from-secop', { process: tender, documentIds: ['PCAP-1'] }, cookie);
    assert.equal(createRes.status, 201, await createRes.clone().text());
    const { project } = await createRes.json();

    const listRes = await req('/api/projects', { headers: { cookie } });
    const projects = (await listRes.json()).projects;
    assert.equal(projects[0].tenderSource, 'placsp');
    assert.equal(projects[0].tenderCountry, 'ES');
    assert.equal(projects[0].tenderCurrency, 'EUR');
    assert.equal(projects[0].tenderTerritory, 'Comunidad de Madrid');

    const importRes = await post(`/api/projects/${project.id}/secop/documents/PCAP-1/import`, {}, cookie);
    assert.equal(importRes.status, 201, await importRes.clone().text());
    const importedFile = (await importRes.json()).file;
    assert.equal(importedFile.name, 'PCAP-2026.pdf');
    assert.equal(importedFile.contentType, 'application/pdf');

    const aliasId = 'licit:00000000-0000-0000-0000-000000000999';
    await db.prepare('INSERT INTO placsp_tenders (id, title, url, synced_at) VALUES (?, ?, ?, ?)')
      .bind(aliasId, tender.title, 'https://contrataciondelsectorpublico.gob.es/wps/poc?idEvl=ABC123&uri=deeplink:detalle_licitacion', Date.now()).run();
    const duplicate = await post('/api/projects/from-secop', {
      process:{...tender,id:aliasId,url:'https://contrataciondelestado.es/wps/poc?idEvl=untrusted'},
    }, cookie);
    assert.equal(duplicate.status, 409);
    assert.deepEqual(await duplicate.json(), {error:'already_saved', projectId:project.id});

  } finally {
    await worker?.dispose();
    await rm(build, { recursive: true, force: true });
  }
});

test('placspService recupera entradas completas cuando el stream Atom se corta por soft deadline o maxBytes', async () => {
  const encoder = new TextEncoder();
  const completePrefix = SAMPLE_ATOM.replace(/<\/feed>\s*$/, '');
  const truncatedSecondEntry = `
  <entry>
    <id>https://contrataciondelsectorpublico.gob.es/sindicacion/licitacionesPerfilContratante/999999</id>
    <title>Entrada incompleta que se corta a mitad`;

  // 1. Soft deadline hit mid-second-entry: should cancel reader and return the 1st complete entry
  let softCancelled = false;
  const softStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(completePrefix));
      controller.enqueue(encoder.encode(truncatedSecondEntry));
    },
    cancel() {
      softCancelled = true;
    },
  });
  const softService = placsp.createPlacspService({
    fetchImpl: async () => new Response(softStream, { status: 200, headers: { 'content-type': 'application/atom+xml' } }),
  });
  const softParsed = await softService.fetchFeedPage(placsp.DEFAULT_FEED_URL, { timeoutMs: 5000, softDeadlineMs: 40 });
  assert.equal(softCancelled, true);
  assert.equal(softParsed.entries.length, 1);
  assert.equal(softParsed.entries[0].reference, 'EXP-2026-001');
  assert.equal(softParsed.nextUrl, 'https://contrataciondelsectorpublico.gob.es/sindicacion/sindicacion_643/page2.atom');

  // 2. Max byte cap hit mid-second-entry: should cancel reader and return the 1st complete entry
  let bytesCancelled = false;
  const bytesStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(completePrefix));
      controller.enqueue(encoder.encode(truncatedSecondEntry));
      controller.enqueue(encoder.encode('x'.repeat(500)));
      controller.close();
    },
    cancel() {
      bytesCancelled = true;
    },
  });
  const bytesService = placsp.createPlacspService({
    fetchImpl: async () => new Response(bytesStream, { status: 200, headers: { 'content-type': 'application/atom+xml' } }),
  });
  const bytesParsed = await bytesService.fetchFeedPage(placsp.DEFAULT_FEED_URL, {
    timeoutMs: 5000,
    softDeadlineMs: 5000,
    maxBytes: encoder.encode(completePrefix).byteLength + 10,
  });
  assert.equal(bytesCancelled, true);
  assert.equal(bytesParsed.entries.length, 1);
  assert.equal(bytesParsed.entries[0].reference, 'EXP-2026-001');

  // 3. Soft deadline hit with 0 complete </entry> tags: should throw TimeoutError
  let emptyCancelled = false;
  const emptyStream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode('<?xml version="1.0"?><feed><updated>2026-11-15T10:00:00Z</updated><entry><title>Solo inicio'));
    },
    cancel() {
      emptyCancelled = true;
    },
  });
  const emptyService = placsp.createPlacspService({
    fetchImpl: async () => new Response(emptyStream, { status: 200, headers: { 'content-type': 'application/atom+xml' } }),
  });
  await assert.rejects(
    () => emptyService.fetchFeedPage(placsp.DEFAULT_FEED_URL, { timeoutMs: 5000, softDeadlineMs: 30 }),
    err => err?.name === 'TimeoutError'
  );
  assert.equal(emptyCancelled, true);
});

test('placspService.searchPscpSocrata construye consultas SoQL válidas y mapea filas', async () => {
  const capturedUrls = [];
  const sampleRows = [
    {
      id_intern: '1001',
      codi_expedient: 'EXP-CAT-2026-01',
      denominacio: "Serveis d'arquitectura de software",
      objecte_contracte: 'Desenvolupament i manteniment',
      nom_organ: 'Generalitat de Catalunya',
      codi_organ: 'ORG-01',
      procediment: 'Obert',
      fase_publicacio: 'Anunci de licitació',
      valor_estimat_contracte: '185000.50',
      codi_cpv: '72200000-7',
      lloc_execucio: 'Barcelona',
      data_publicacio_anunci: '2026-11-10T09:00:00.000',
      termini_presentacio_ofertes: '2026-12-01T14:00:00.000',
      enllac_publicacio: { url: 'https://contractaciopublica.cat/ca/detall-publicacio/1001' },
    },
    {
      id_intern: '1002',
      codi_expedient: 'EXP-CAT-2026-02',
      denominacio: 'Servicios de consultoría cloud',
      nom_organ: 'Ajuntament de Girona',
      procediment: 'Obert simplificat',
      fase_publicacio: 'Anunci de licitació',
      valor_estimat_contracte: '90000',
      codi_cpv: '72220000',
      lloc_execucio: 'Girona',
      data_publicacio_anunci: '2026-11-09T10:00:00.000',
    },
    {
      id_intern: '1003',
      codi_expedient: 'EXP-CAT-2026-03',
      denominacio: 'Servicios extra para comprobar truncado',
      nom_organ: 'Diputació de Tarragona',
      fase_publicacio: 'Anunci de licitació',
      valor_estimat_contracte: '60000',
      codi_cpv: '72000000',
      data_publicacio_anunci: '2026-11-08T10:00:00.000',
    },
  ];

  const service = placsp.createPlacspService({
    fetchImpl: async url => {
      capturedUrls.push(String(url));
      return new Response(JSON.stringify(sampleRows), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    },
  });

  const res = await service.searchPscpSocrata({
    keyword: "servicios d'software",
    classificationClass: '722',
    columnFilters: {entity: 'Girona', value: '90000', deadline: '2026-12-01'},
    department: 'Barcelona',
    modality: 'Obert',
    entity: 'Generalitat',
    reference: 'EXP-CAT-2026',
    contractType: '2',
    fromDate: '2026-11-01',
    minValue: 50000,
    maxValue: 250000,
    limit: 2,
    offset: 4,
    sortBy: 'value',
    sortDirection: 'asc',
  });

  assert.equal(capturedUrls.length, 1);
  const parsedUrl = new URL(capturedUrls[0]);
  assert.equal(parsedUrl.origin + parsedUrl.pathname, 'https://analisi.transparenciacatalunya.cat/resource/ybgg-dgi6.json');
  const where = parsedUrl.searchParams.get('$where');
  assert.ok(where.includes("fase_publicacio like '%licitaci%'"), where);
  assert.ok(where.includes("upper(denominacio) like '%SERVICIOS D''SOFTWARE%'"), where);
  assert.ok(where.includes("upper(objecte_contracte) like '%SERVICIOS D''SOFTWARE%'"), where);
  assert.ok(where.includes("upper(nom_organ) like '%SERVICIOS D''SOFTWARE%'"), where);
  assert.ok(where.includes("upper(codi_expedient) like '%SERVICIOS D''SOFTWARE%'"), where);
  assert.ok(where.includes("codi_cpv like '722%'"), where);
  assert.ok(where.includes("upper(lloc_execucio) like '%BARCELONA%'"), where);
  assert.ok(where.includes("upper(procediment) like '%OBERT%'"), where);
  assert.ok(where.includes("upper(nom_organ) like '%GENERALITAT%'"), where);
  assert.ok(where.includes("upper(codi_expedient) like '%EXP-CAT-2026%'"), where);
  assert.ok(where.includes("upper(tipus_contracte) like '%SERVEIS%'"), where);
  assert.ok(where.includes("data_publicacio_anunci >= '2026-11-01T00:00:00'"), where);
  assert.ok(where.includes('valor_estimat_contracte >= 50000'), where);
  assert.ok(where.includes('valor_estimat_contracte <= 250000'), where);
  assert.ok(where.includes("upper(nom_organ) like '%GIRONA%'"), where);
  assert.ok(where.includes('valor_estimat_contracte = 90000'), where);
  assert.ok(where.includes("termini_presentacio_ofertes >= '2026-12-01T00:00:00'"), where);
  assert.ok(where.includes("termini_presentacio_ofertes < '2026-12-02T00:00:00'"), where);
  assert.equal(parsedUrl.searchParams.get('$limit'), '3');
  assert.equal(parsedUrl.searchParams.get('$offset'), '4');
  assert.equal(parsedUrl.searchParams.get('$order'), 'valor_estimat_contracte ASC');

  assert.equal(res.truncated, true);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].id, 'pscp:1001');
  assert.equal(res.items[0].source, 'placsp');
  assert.equal(res.items[0].country, 'ES');
  assert.equal(res.items[0].currency, 'EUR');
  assert.equal(res.items[0].value, 185000.5);
  assert.equal(res.items[0].classificationCode, '72200000');
  assert.deepEqual(res.items[0].cpvCodes, ['72200000']);
  assert.equal(res.items[0].url, 'https://contractaciopublica.cat/ca/detall-publicacio/1001');

  await service.searchPscpSocrata({openOnly:true, deadlineCutoff:placsp.placspDeadlineCutoff(new Date('2026-07-01T10:00:00Z'))});
  assert.equal(new URL(capturedUrls[1]).searchParams.get('$where'),
    "fase_publicacio = 'Anunci de licitació' AND termini_presentacio_ofertes > '2026-07-01T12:00:00'");
});

test('PLACSP carga las oportunidades de PSCP cuando Atom responde vacío', async () => {
  const urls = [];
  const service = placsp.createPlacspService({
    fetchImpl: async url => {
      urls.push(url);
      return url === placsp.DEFAULT_FEED_URL
        ? new Response('<feed><updated>2026-11-17T12:00:00Z</updated></feed>')
        : Response.json([{id_intern: '1234', denominacio: 'Obres municipals'}]);
    },
  });
  const {entries} = await service.fetchLatestEntries({maxPages: 1});
  assert.deepEqual(entries.map(item => item.id), ['pscp:1234']);
  assert.equal(new URL(urls[1]).hostname, 'analisi.transparenciacatalunya.cat');
});

test('placsp-portal y placsp-search decodifican HTML, parsean detalles y buscan licitaciones y documentos', async () => {
  assert.equal(placspPortal.decodePlacspMarkup('Protecci&#243;n &amp; Gesti&oacute;n 1&ordm; &#x20AC;'), 'Protección & Gestión 1º €');
  const idA = await placspPortal.portalTenderId('https://contrataciondelsectorpublico.gob.es/wps/poc?idEvl=ABC+123&uri=deeplink:detalle_licitacion');
  const idB = await placspPortal.portalTenderId('https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=ABC%20123');
  assert.match(idA, /^portal:[a-f0-9]{24}$/);
  assert.equal(idA, idB);

  const detailHtml = `
    <span id="app:form1:text_Expediente">EXP-PORTAL-01</span>
    <span id="app:form1:text_ObjetoContrato">Plataforma de gesti&oacute;n cloud</span>
    <span id="app:form1:text_OC_con">Ministerio de Transformaci&#243;n Digital</span>
    <span id="app:form1:text_IdOrganoContratacion">ORG-99</span>
    <span id="app:form1:text_Estado">Publicada</span>
    <span id="app:form1:text_Presupuesto">1.250.500,75</span>
    <span id="app:form1:text_TipoContrato">Servicios</span>
    <span id="app:form1:text_Procedimiento">Abierto</span>
    <span id="app:form1:text_CPV">72200000-Servicios de programaci&oacute;n.</span>
    <span id="app:form1:text_LugarEjecucion">Espa&ntilde;a - Madrid</span>
    <span id="app:form1:text_FechaPresentacionOfertaConHora">15/12/2099 14:00</span>
    <table id="myTablaDetalleVISUOE"><tr><td>01/11/2099</td><td>Anuncio de Licitaci&oacute;n</td></tr></table>
  `;
  const parsedDetail = placspPortal.parsePlacspDetailHtml(detailHtml, 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=ABC%2B123');
  assert.equal(parsedDetail.reference, 'EXP-PORTAL-01');
  assert.equal(parsedDetail.title, 'Plataforma de gestión cloud');
  assert.equal(parsedDetail.value, 1250500.75);
  assert.equal(parsedDetail.statusCode, 'PUB');
  assert.equal(parsedDetail.deadline, '2099-12-15T14:00:00');
  assert.equal(parsedDetail.territory, 'Madrid');
  assert.deepEqual(parsedDetail.cpvCodes, ['72200000']);
  assert.equal(parsedDetail.publicationDate, '2099-11-01');
  assert.equal(parsedDetail.modality, 'Abierto · Servicios');

  const fId = 'viewns_Z7_AVEQAI930OBRD02JPMTPG21004_:form1';
  let step = '';
  const mockPortalFetch = async (url, init = {}) => {
    const target = String(url);
    if (target.startsWith(placspSearch.PLACSP_BUSQUEDA_URL) && (!init.method || init.method === 'GET')) {
      step = 'landing';
      return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step1">
        <input type="hidden" name="${fId}_SUBMIT" value="1" />
        <input type="hidden" name="javax.faces.ViewState" value="vs-1" />
      </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8', 'set-cookie': 'JSESSIONID=portal1; Path=/' } });
    }
    if (target.endsWith('/step1')) {
      const form = new URLSearchParams(init.body);
      assert.equal(form.get(`${fId}:_idcl`), `${fId}:linkFormularioBusqueda`);
      step = 'form';
      return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
        <input type="text" name="${fId}:cpvMultiple:codigoCpv" value="" />
        <input type="text" name="${fId}:texoorganoMAQ" value="" />
        <select name="${fId}:estadoLici"><option value="00">Todos</option><option value="PUB">Publicada</option></select>
        <select id="comboCPVnoPrincipal" name="cpv"><option value=""></option></select>
        <input type="hidden" name="javax.faces.ViewState" value="vs-2" />
      </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
    }
    if (target.endsWith('/step2')) {
      const form = new URLSearchParams(init.body);
      if (form.get('parametroAnyadir') === 'cpvMultiple') {
        const cpv = form.get(`${fId}:cpvMultiple:codigoCpv`);
        const opt = cpv === '72200000' ? `<option value="72200000">72200000-Software</option>` : '<option value=""></option>';
        return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
          <select id="comboCPVnoPrincipal" name="cpv">${opt}</select>
          <input type="hidden" name="javax.faces.ViewState" value="vs-3" />
        </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
      }
      assert.equal(form.get(`${fId}:estadoLici`), 'PUB');
      assert.equal(form.get(`${fId}:texoorganoMAQ`), 'Ministerio');
      return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
        <input type="hidden" name="javax.faces.ViewState" value="vs-4" />
        <span id="${fId}:textfooterTotalTotalMAQ">1</span>
        <table id="myTablaBusquedaCustom"><tr><th>Expediente</th></tr>
          <tr>
            <td><div class="cell-order"><div class="flex"><a onclick="[['idLicitacion','555']]"><span id="${fId}:textoEnlace_0">EXP-LIVE-1</span></a></div><a href="https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=LIVE1">link</a></div><div>Servicio cloud estatal</div></td>
            <td><div>Servicios</div></td><td>Publicada</td><td>120.000,00</td><td>31/12/2099</td><td>Ministerio de Ciencia</td>
          </tr>
        </table></form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
    }
    throw new Error('Unexpected URL ' + target);
  };

  const live = await placspSearch.searchPlacspPortalLicitaciones(
    { classificationClass: '722000', entity: 'Ministerio', openOnly: true },
    '2026-11-20T11:00:00',
    20,
    { fetchImpl: mockPortalFetch }
  );
  assert.equal(step, 'form');
  assert.equal(live.items.length, 1);
  assert.match(live.items[0].id, /^portal:/);
  assert.equal(live.items[0].reference, 'EXP-LIVE-1');
  assert.equal(live.items[0].value, 120000);
  assert.equal(live.items[0].classificationCode, '72200000');

  const rejectedCpv = await placspSearch.searchPlacspPortalLicitaciones(
    { classificationClass: '99999999', openOnly: true },
    '2026-11-20T11:00:00',
    20,
    { fetchImpl: mockPortalFetch }
  );
  assert.deepEqual(rejectedCpv.items, []);
});

test('web-api integra el buscador oficial PLACSP (estructurado y texto libre híbrido) con paginación e importación', async () => {
  const build = await mkdtemp(join(tmpdir(), 'savia-placsp-portal-'));
  let worker;
  try {
    execFileSync('pnpm', ['exec', 'wrangler', 'deploy', '--dry-run', '--outdir', build], {
      cwd: root,
      stdio: 'pipe',
      env: { ...process.env, CLOUDFLARE_SEND_METRICS: 'false' },
    });

    const fId = 'viewns_Z7_AVEQAI930OBRD02JPMTPG21004_:form1';
    const dId = 'viewns_Z7_BS88AB1A0OUMA0IL1IQEP210C1_:j_id_a';
    let licitAvailable = true;
    let licitCalls = 0;
    let atomCalls = 0;
    const portalCriteria = [];

    const makeRow = (idx, { ref = `EXP-${idx}`, title = `Servicio oficial ${idx}`, idEvl = `EVL${idx}`, deadline = '31/12/2099', amount = '180.000,50', type = 'Servicios', entity = 'Ministerio de Industria' } = {}) => `
      <tr>
        <td>
          <div class="cell-order"><div class="flex"><a href="#" onclick="return [['idLicitacion','${1000 + idx}']];"><span id="${fId}:textoEnlace_${idx}">${ref}</span></a></div>
          <a href="https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=${encodeURIComponent(idEvl)}">Ver</a></div>
          <div>${title}</div>
        </td>
        <td><div>${type}</div><div></div></td>
        <td>Publicada</td>
        <td class="textAlignRight">${amount}</td>
        <td>${deadline}</td>
        <td>${entity}</td>
      </tr>`;

    const outboundService = async request => {
      const url = new URL(request.url);
      if (url.hostname === 'api.licit.es') {
        licitCalls++;
        if (!licitAvailable) return new Response(null, { status: 503 });
        return Response.json({
          resultados: [{
            id: '00000000-0000-0000-0000-000000000777',
            expediente: 'EXP-SHARED',
            titulo: 'Obra de defensa compartida',
            organo: 'Confederación Hidrográfica',
            estado: 'EN PLAZO',
            presupuesto_sin_iva: 500000,
            fecha_publicacion: '2026-11-18',
            fecha_limite: '2099-12-20',
            cpv_principal: '45246400',
            url_place: 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=SHARED1',
          }],
        });
      }
      if (url.hostname === 'analisi.transparenciacatalunya.cat') {
        return Response.json([]);
      }
      if (url.hostname === 'contrataciondelsectorpublico.gob.es') {
        atomCalls++;
        return new Response('<feed xmlns="http://www.w3.org/2005/Atom"></feed>', { headers: { 'content-type': 'application/atom+xml' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname === '/wps/portal/plataforma/buscadores/busqueda') {
        return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step1">
          <input type="hidden" name="${fId}_SUBMIT" value="1" />
          <input type="hidden" name="javax.faces.ViewState" value="vs-land" />
        </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8', 'set-cookie': 'JSESSIONID=test1; Path=/' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname.endsWith('/busqueda/step1')) {
        return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
          <input type="text" name="${fId}:cpvMultiple:codigoCpv" value="" />
          <input type="text" name="${fId}:texoorganoMAQ" value="" />
          <input type="text" name="${fId}:text71ExpMAQ" value="" />
          <select name="${fId}:combo1MAQ"><option value="00">Todos</option></select>
          <select name="${fId}:estadoLici"><option value="00">Todos</option></select>
          <select name="${fId}:Financiacion"><option value="00">Todas</option></select>
          <select id="comboCPVnoPrincipal" name="cpv"><option value=""></option></select>
          <input type="hidden" name="javax.faces.ViewState" value="vs-form" />
        </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname.endsWith('/busqueda/step2')) {
        const form = new URLSearchParams(await request.text());
        if (form.get('parametroAnyadir') === 'cpvMultiple') {
          const code = form.get(`${fId}:cpvMultiple:codigoCpv`);
          return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
            <select id="comboCPVnoPrincipal" name="cpv"><option value="${code}">${code}-Valid</option></select>
            <input type="hidden" name="javax.faces.ViewState" value="vs-cpv" />
          </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
        }
        if (form.has(`${fId}:bt_next`)) {
          return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
            <input type="hidden" name="javax.faces.ViewState" value="vs-p2" />
            <span id="${fId}:textfooterTotalTotalMAQ">21</span>
            <table id="myTablaBusquedaCustom"><tr><th>Expediente</th></tr>${makeRow(20, { ref: 'EXP-PORTAL-20', title: 'Contrato página 2', idEvl: 'PORTAL20' })}</table>
          </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
        }
        portalCriteria.push(Object.fromEntries(form.entries()));
        const rows = Array.from({ length: 20 }, (_, idx) => makeRow(idx, {
          ref: `EXP-PORTAL-${idx}`,
          title: idx === 0 ? 'Auditoría de ciberseguridad' : `Servicio oficial ${idx}`,
          idEvl: `PORTAL${idx}`,
        })).join('');
        return new Response(`<form id="${fId}" method="post" action="/wps/portal/plataforma/buscadores/busqueda/step2">
          <input type="hidden" name="javax.faces.ViewState" value="vs-p1" />
          <span id="${fId}:textfooterTotalTotalMAQ">21</span>
          <input type="submit" name="${fId}:bt_next" value="Siguiente &gt;&gt;" />
          <table id="myTablaBusquedaCustom"><tr><th>Expediente</th></tr>${rows}</table>
        </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname === '/wps/portal/plataforma/buscador/') {
        return new Response(`<form id="${dId}" method="post" action="/wps/portal/plataforma/buscador/search">
          <input type="text" name="${dId}:boxSearch" value="" />
          <input type="hidden" name="javax.faces.ViewState" value="vs-doc" />
        </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8', 'set-cookie': 'JSESSIONID=doc1; Path=/' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname === '/wps/portal/plataforma/buscador/search') {
        return new Response(`<form id="${dId}" method="post" action="/wps/portal/plataforma/buscador/search">
          <input type="hidden" name="javax.faces.ViewState" value="vs-doc2" />
          <table id="${dId}:tableResultSearch">
            <tr><th>Resultados</th></tr>
            <tr><td></td><td><span id="${dId}:tableResultSearch:0:textColumnaExpedienteResultado">EXP-SHARED. Obra de defensa compartida</span>
              <a href="https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=SHARED1">Detalle</a></td>
              <td><span id="${dId}:tableResultSearch:0:textColumnaDateResultado">18/11/2026</span></td></tr>
            <tr><td></td><td><span id="${dId}:tableResultSearch:1:textColumnaExpedienteResultado">EXP-DOC-ONLY. Canalización de aguas pluviales</span>
              <a href="https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&amp;idEvl=DOCONLY1">Detalle</a></td>
              <td><span id="${dId}:tableResultSearch:1:textColumnaDateResultado">19/11/2026</span></td></tr>
          </table>
        </form>`, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname === '/wps/poc') {
        const idEvl = url.searchParams.get('idEvl');
        if (idEvl === 'PORTAL0') {
          return new Response(`
            <span id="app:form1:text_Expediente">EXP-PORTAL-0</span>
            <span id="app:form1:text_ObjetoContrato">Auditoría de ciberseguridad</span>
            <span id="app:form1:text_OC_con">Ministerio de Industria</span>
            <span id="app:form1:text_Estado">Publicada</span>
            <span id="app:form1:text_Presupuesto">180.000,50</span>
            <span id="app:form1:text_TipoContrato">Servicios</span>
            <span id="app:form1:text_Procedimiento">Abierto</span>
            <span id="app:form1:text_CPV">72200000-Software.</span>
            <span id="app:form1:text_LugarEjecucion">España - Comunidad de Madrid</span>
            <span id="app:form1:text_FechaPresentacionOfertaConHora">31/12/2099 14:00</span>
            <table id="myTablaDetalleVISUOE"><tr><td>15/11/2026</td><td>Pliego de Cláusulas Administrativas</td>
              <td><a href="https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=PORTAL-PCAP"><img alt="Documento pdf"></a></td></tr></table>
          `, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
        }
        return new Response(`
          <span id="app:form1:text_Expediente">${idEvl === 'SHARED1' ? 'EXP-SHARED' : 'EXP-DOC-ONLY'}</span>
          <span id="app:form1:text_ObjetoContrato">${idEvl === 'SHARED1' ? 'Obra de defensa compartida' : 'Canalización de aguas pluviales'}</span>
          <span id="app:form1:text_OC_con">Confederación Hidrográfica</span>
          <span id="app:form1:text_Estado">Publicada</span>
          <span id="app:form1:text_Presupuesto">500.000,00</span>
          <span id="app:form1:text_TipoContrato">Obras</span>
          <span id="app:form1:text_Procedimiento">Abierto</span>
          <span id="app:form1:text_CPV">45246400-Obras hidráulicas.</span>
          <span id="app:form1:text_LugarEjecucion">España - Zaragoza</span>
          <span id="app:form1:text_FechaPresentacionOfertaConHora">20/12/2099 12:00</span>
        `, { headers: { 'content-type': 'text/html; charset=UTF-8' } });
      }
      if (url.hostname === 'contrataciondelestado.es' && url.pathname === '/FileSystem/servlet/GetDocumentByIdServlet') {
        return new Response('%PDF-1.4 pliego oficial', { headers: { 'content-type': 'application/pdf' } });
      }
      return new Response('Not found', { status: 404 });
    };

    worker = new Miniflare(convertV4MiniflareOptions({
      modules: true,
      script: await readFile(join(build, 'index.js'), 'utf8'),
      compatibilityDate: '2026-10-30',
      compatibilityFlags: ['nodejs_compat'],
      d1Databases: { DB: 'placsp-portal-test' },
      r2Buckets: ['FILES'],
      bindings: {
        AUTH_ALLOW_REGISTRATION: 'true',
        BETTER_AUTH_SECRET: 'test-secret-0123456789-abcdefghijklmnopqrstuvwxyz',
        BETTER_AUTH_URL: 'http://localhost',
      },
      outboundService,
    }));
    const db = await worker.getD1Database('DB');
    for (const file of (await readdir(join(root, 'migrations'))).filter(x => x.endsWith('.sql')).sort()) {
      for (const sql of (await readFile(join(root, 'migrations', file), 'utf8')).split(';').map(x => x.trim()).filter(Boolean)) {
        await db.prepare(sql).run();
      }
    }
    const req = (path, opts = {}) => worker.dispatchFetch(`http://localhost${path}`, opts);
    const post = (path, body, cookie) => req(path, {
      method: 'POST',
      headers: { origin: 'http://localhost', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
    const signup = await post('/api/auth/sign-up/email', { name: 'ana', email: 'ana@example.es', password: 'password-123456' });
    const cookie = signup.headers.get('set-cookie').split(';')[0];

    // 1. Structured official search: bypasses licit.es & Atom, paginates, enriches detail, imports PDF
    const p1Res = await post('/api/secop/search', {
      dataset: 'placsp',
      classificationClass: '722000',
      entity: 'Industria',
      reference: 'EXP-PORTAL',
      contractType: '2',
      euFunded: 'EU',
      fromDate: '2026-11-01',
      openOnly: true,
    }, cookie);
    assert.equal(p1Res.status, 200);
    const p1 = (await p1Res.json()).data;
    assert.equal(p1.partial, undefined);
    assert.equal(p1.items.length, 20);
    assert.equal(p1.truncated, true);
    assert.match(p1.items[0].id, /^portal:/);
    assert.equal(licitCalls, 0);
    assert.equal(atomCalls, 0);
    assert.equal(portalCriteria[0][`${fId}:combo1MAQ`], '2');
    assert.equal(portalCriteria[0][`${fId}:Financiacion`], 'EU');
    assert.equal(portalCriteria[0][`${fId}:textMinFecAnuncioMAQ2`], '01-11-2026');

    const p2Res = await post('/api/secop/search', {
      dataset: 'placsp',
      classificationClass: '722000',
      entity: 'Industria',
      reference: 'EXP-PORTAL',
      contractType: '2',
      euFunded: 'EU',
      fromDate: '2026-11-01',
      openOnly: true,
      offset: 20,
    }, cookie);
    const p2 = (await p2Res.json()).data;
    assert.equal(p2.items.length, 1);
    assert.equal(p2.items[0].reference, 'EXP-PORTAL-20');
    assert.equal(p2.truncated, false);

    const p10Res = await post('/api/secop/search', {
      dataset: 'placsp',
      classificationClass: '722000',
      entity: 'Industria',
      reference: 'EXP-PORTAL',
      contractType: '2',
      euFunded: 'EU',
      fromDate: '2026-11-01',
      openOnly: true,
      limit: 10,
      offset: 0,
    }, cookie);
    assert.equal(p10Res.status, 200);
    const p10 = (await p10Res.json()).data;
    assert.equal(p10.items.length, 10);
    assert.equal(p10.truncated, true);

    const p10NextRes = await post('/api/secop/search', {
      dataset: 'placsp',
      classificationClass: '722000',
      entity: 'Industria',
      reference: 'EXP-PORTAL',
      contractType: '2',
      euFunded: 'EU',
      fromDate: '2026-11-01',
      openOnly: true,
      limit: 10,
      offset: 10,
    }, cookie);
    assert.equal(p10NextRes.status, 200);
    const p10Next = (await p10NextRes.json()).data;
    assert.equal(p10Next.items.length, 10);
    assert.equal(p10Next.truncated, true);
    assert.ok(!p10Next.items.some(item => p10.items.some(first => first.id === item.id)));

    for (const badLimit of [0, 51, -1, 1.5]) {
      const invalidLimit = await post('/api/secop/search', { dataset: 'placsp', limit: badLimit }, cookie);
      assert.equal(invalidLimit.status, 400);
    }

    const detail = (await (await req(`/api/secop/detail?source=placsp&id=${encodeURIComponent(p1.items[0].id)}`, { headers: { cookie } })).json()).data;
    assert.equal(detail.territory, 'Comunidad de Madrid');
    assert.equal(detail.deadline, '2099-12-31T14:00:00');

    const catalog = (await (await req(`/api/secop/documents?source=placsp&id=${encodeURIComponent(p1.items[0].id)}`, { headers: { cookie } })).json()).data;
    assert.equal(catalog.items.length, 1);
    assert.match(catalog.items[0].id, /^PLACSP-/);

    const created = await (await post('/api/projects/from-secop', { process: detail, documentIds: [catalog.items[0].id] }, cookie)).json();
    const beforeImports = await (await req(`/api/projects/${created.project.id}/secop/imports`, { headers: { cookie } })).json();
    assert.equal(beforeImports.items[0].id, catalog.items[0].id);
    assert.equal(beforeImports.items[0].name, catalog.items[0].name);
    assert.match(beforeImports.items[0].downloadUrl || '', /^https:\/\/contrataciondelestado\.es\/FileSystem\/servlet\/GetDocumentByIdServlet/);
    assert.equal(beforeImports.items[0].state, 'pending');
    const imp = await post(`/api/projects/${created.project.id}/secop/imports/${catalog.items[0].id}`, {}, cookie);
    assert.equal(imp.status, 201);
    const afterImports = await (await req(`/api/projects/${created.project.id}/secop/imports`, { headers: { cookie } })).json();
    assert.equal(afterImports.items[0].name, catalog.items[0].name);
    assert.match(afterImports.items[0].downloadUrl || '', /^https:\/\/contrataciondelestado\.es\/FileSystem\/servlet\/GetDocumentByIdServlet/);
    assert.equal(afterImports.items[0].state, 'imported');

    // 2. Keyword hybrid search merges licit.es + Buscador de Documentos and deduplicates SHARED1
    const hybrid = (await (await post('/api/secop/search', { dataset: 'placsp', keyword: 'defensa', openOnly: true }, cookie)).json()).data;
    assert.equal(hybrid.partial, undefined);
    assert.equal(hybrid.items.filter(x => x.reference === 'EXP-SHARED').length, 1);
    assert.ok(hybrid.items.some(x => x.reference === 'EXP-DOC-ONLY' && x.id.startsWith('portal:')));

    // 3. Keyword search still succeeds (200, non-partial) via official portal when licit.es returns 503
    licitAvailable = false;
    const portalOnlyKeyword = await post('/api/secop/search', { dataset: 'placsp', keyword: 'pluviales', openOnly: true, fresh: true }, cookie);
    assert.equal(portalOnlyKeyword.status, 200);
    const portalOnlyData = (await portalOnlyKeyword.json()).data;
    assert.equal(portalOnlyData.partial, undefined);
    assert.ok(portalOnlyData.items.some(x => x.reference === 'EXP-SHARED' && x.id.startsWith('portal:')));
    assert.ok(portalOnlyData.items.some(x => x.reference === 'EXP-DOC-ONLY' && x.id.startsWith('portal:')));
  } finally {
    await worker?.dispose();
    await rm(build, { recursive: true, force: true });
  }
});

test('fetchPlacspPortalDocuments envía cabeceras de navegador y extrae documentos XML/PDF del portal', async () => {
  const seenHeaders = [];
  const targetUrl = 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=HEADERS123';
  const xmlDocUrl = 'https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=XMLDOC1';
  const pdfDocUrl = 'https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=PDFDOC1';
  const pcapUrl = 'https://contrataciondelestado.es/FileSystem/servlet/GetDocumentByIdServlet?DocumentIdParam=PCAP1';
  const html = `
    <span id="app:form1:text_Expediente">CO-034/2026</span>
    <span id="app:form1:text_ObjetoContrato">Servicio de transporte</span>
    <span id="app:form1:text_OC_con">Consorcio</span>
    <table id="myTablaDetalleVISUOE">
      <tr>
        <td>20/11/2026</td>
        <td>Pliego</td>
        <td>
          <a href="${pdfDocUrl}"><img alt="Documento pdf"></a>
          <a href="${xmlDocUrl}"><img alt="Documento xml"></a>
        </td>
      </tr>
    </table>
  `;
  const codiceXml = `<?xml version="1.0" encoding="UTF-8"?>
    <ContractFolderStatus xmlns:cbc="urn:dgpe:names:draft:codice:schema:xsd:CommonBasicComponents-2"
                          xmlns:cac="urn:dgpe:names:draft:codice:schema:xsd:CommonAggregateComponents-2">
      <cac:LegalDocumentReference>
        <cbc:ID>PCAP_CO-034_2026.pdf</cbc:ID>
        <cac:Attachment><cac:ExternalReference><cbc:URI>${pcapUrl}</cbc:URI></cac:ExternalReference></cac:Attachment>
      </cac:LegalDocumentReference>
    </ContractFolderStatus>
  `;
  const fetchImpl = async (href, options = {}) => {
    seenHeaders.push({ href, headers: options.headers || {} });
    const ua = options.headers?.['User-Agent'] || '';
    const accept = options.headers?.Accept || '';
    const lang = options.headers?.['Accept-Language'] || '';
    if (!ua.includes('Mozilla/') || !accept || (href.includes('/wps/poc') && !lang)) {
      return new Response('', { status: 403 });
    }
    if (href === xmlDocUrl) {
      return new Response(codiceXml, { status: 200, headers: { 'content-type': 'application/xml' } });
    }
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=UTF-8' } });
  };
  const docs = await placspPortal.fetchPlacspPortalDocuments(targetUrl, { fetchImpl });
  assert.equal(seenHeaders.length, 2);
  assert.match(seenHeaders[0].headers['User-Agent'] || '', /Mozilla\//);
  assert.ok(seenHeaders[0].headers.Accept?.includes('text/html'));
  assert.equal(seenHeaders[0].headers['Accept-Language'], 'es-ES,es;q=0.9');
  assert.deepEqual(docs.map(d => d.name), ['Pliego.pdf', 'PCAP_CO-034_2026.pdf']);
});

test('validatePlacspUrl y portales agregados (Andalucía, Euskadi y Cataluña)', async () => {
  assert.ok(placsp.validatePlacspUrl('https://www.juntadeandalucia.es/haciendayadministracionpublica/apl/pdc_sirec/perfiles-licitaciones/detalle-licitacion.jsf?idExpediente=1039564'));
  assert.ok(placsp.validatePlacspUrl('https://www.juntadeandalucia.es/haciendayadministracionpublica/apl/pdc_sirec_documentacion/rest/descargar/documento/446917'));
  assert.equal(placsp.validatePlacspUrl('https://www.juntadeandalucia.es/otro/sitio.pdf'), '');
  assert.ok(placsp.validatePlacspUrl('https://www.contratacion.euskadi.eus/ac70cPublicidadWar/downloadDokusiREST/descargaFicheroPorIdFichero?idFichero=6568269&R01HNoPortal=true'));

  const makeAgrHtml = agrUrl => `
    <span id="view:form1:text_Expediente">CONTR 2026 0000401891</span>
    <span id="view:form1:text_ObjetoContrato">Suministro varas</span>
    <span id="view:form1:text_Estado">Publicada</span>
    <span id="view:form1:text_OC_sin">Agencia Andaluza</span>
    <span id="view:form1:text_CPV">31680000-6 Material eléctrico.</span>
    <span id="view:form1:text_LugarEjecucion">España - Andalucía</span>
    <a id="view:form1:link_EnlaceLicAgr" href="${agrUrl}"><span id="view:form1:text_EnlaceLicAgr">${agrUrl}</span></a>
    <table id="myTablaDetallePublicacionesPlatAgreVISUOE">
      <tr><td>25/11/2026</td><td>Anuncio de Licitación</td><td>Perfil del contratante</td></tr>
    </table>
  `;

  // 1. Metadata parsing for Plataformas Agregadas
  const andUrl = 'https://www.juntadeandalucia.es/haciendayadministracionpublica/apl/pdc_sirec/perfiles-licitaciones/detalle-licitacion.jsf?idExpediente=1039564';
  const parsedAgr = placspPortal.parsePlacspDetailHtml(makeAgrHtml(andUrl), 'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=AGR1');
  assert.equal(parsedAgr.entity, 'Agencia Andaluza');
  assert.equal(parsedAgr.publicationDate, '2026-11-25');
  assert.equal(parsedAgr.territory, 'Andalucía');
  assert.deepEqual(parsedAgr.cpvCodes, ['31680000']);

  // 2. Andalucía documents + announcements
  const andDocs = await placspPortal.fetchPlacspPortalDocuments(
    'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=AND1',
    {
      fetchImpl: async (href, opts = {}) => {
        if (String(href).includes('sirec_pdc_expedientes_details')) {
          assert.equal(opts.method, 'POST');
          assert.equal(JSON.parse(opts.body).query.match._id, '1039564');
          return Response.json({
            hits: {
              hits: [{
                _source: {
                  documentos: [
                    { id: 446917, estado: 'Activo', categoria: 'PPT - Pliego de prescripciones técnicas', nombre: 'PPT.PDF', descarga: 'https://www.juntadeandalucia.es/haciendayadministracionpublica/apl/pdc_sirec_documentacion/rest/descargar/documento/446917' },
                    { id: 446916, estado: 'Inactivo', categoria: 'DOC', nombre: 'Viejo.pdf', descarga: 'https://www.juntadeandalucia.es/haciendayadministracionpublica/apl/pdc_sirec_documentacion/rest/descargar/documento/446916' },
                  ],
                  anuncios: [
                    { activo: true, referencia: '2026-0002011325', tipoAnuncio: { denominacion: 'Anuncio de licitación' }, descarga: 'https://www.juntadeandalucia.es/haciendayadministracionpublica/apl/pdc_sirec_documentacion/rest/descargar/anuncio/963485' },
                  ],
                },
              }],
            },
          });
        }
        return new Response(makeAgrHtml(andUrl), { status: 200, headers: { 'content-type': 'text/html' } });
      },
    }
  );
  assert.deepEqual(andDocs.map(d => [d.id, d.name, d.docType]), [
    ['AND-DOC-446917', 'PPT.PDF', 'PPT'],
    ['AND-AN-963485', 'Anuncio de licitación (2026-0002011325).pdf', 'ANUNCIO'],
  ]);

  // 3. Euskadi documents
  const euskUrl = 'https://www.contratacion.euskadi.eus/webkpe00-kpeperfi/es/contenidos/anuncio_contratacion/expek_guk24836/es_doc/index.html';
  const euskDocs = await placspPortal.fetchPlacspPortalDocuments(
    'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=EUSK1',
    {
      fetchImpl: async href => {
        if (String(href).includes('contratacion.euskadi.eus')) {
          return new Response('<a onclick="descargarFichero(\'6568269\')"><i>26924836_Resolucion.pdf</i></a>', { status: 200, headers: { 'content-type': 'text/html' } });
        }
        return new Response(makeAgrHtml(euskUrl), { status: 200, headers: { 'content-type': 'text/html' } });
      },
    }
  );
  assert.equal(euskDocs.length, 1);
  assert.equal(euskDocs[0].id, 'EUSK-6568269');
  assert.equal(euskDocs[0].name, '26924836_Resolucion.pdf');
  assert.match(euskDocs[0].url, /descargaFicheroPorIdFichero\?idFichero=6568269/);

  // 4. Cataluña direct portal API documents (dades.publicacio...docs)
  const catUrl = 'https://contractaciopublica.cat/ca/detall-publicacio/42ed8606-a277-4602-8702-182f090ff70d/300951145';
  const catDocs = await placspPortal.fetchPlacspPortalDocuments(
    'https://contrataciondelestado.es/wps/poc?uri=deeplink:detalle_licitacion&idEvl=CAT1',
    {
      fetchImpl: async href => {
        if (String(href).includes('/portal-api/detall-publicacio-expedient/42ed8606-a277-4602-8702-182f090ff70d/300951145')) {
          return Response.json({
            dades: {
              publicacio: {
                dadesPublicacio: {
                  plecsDeClausulesAdministratives: {
                    docs: [{ id: 302842119, titol: 'Plec.pdf', hash: '4AC345', mida: 884700 }],
                  },
                },
              },
            },
          });
        }
        return new Response(makeAgrHtml(catUrl), { status: 200, headers: { 'content-type': 'text/html' } });
      },
    }
  );
  assert.equal(catDocs.length, 1);
  assert.equal(catDocs[0].id, 'PCAP-302842119');
  assert.equal(catDocs[0].url, 'https://contractaciopublica.cat/portal-api/descarrega-document/302842119/4AC345');
});
