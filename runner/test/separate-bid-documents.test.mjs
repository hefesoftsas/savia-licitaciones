import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createWordExportHandler} from '../technical-plan-export.mjs';

test('exports the three Spanish envelopes in a ZIP with only technical chapters in B', async () => {
  const client = createRequire(new URL('../../client/package.json', import.meta.url));
  const AdmZip = client('adm-zip');
  const {Document, Packer, Paragraph} = client('docx');
  const word = text => Packer.toBuffer(new Document({sections:[{children:[new Paragraph(text)]}]}));
  const snapshot = {
    projectTitle:'Mantenimiento & mejoras', tenderReference:'EXP-2026/72', contractingAuthority:'Ayuntamiento de Noja',
    outline:[
      {id:'technical',title:'Metodología',number:'2',attr:'技术',content:'Método de las inspecciones'},
      {id:'commercial',title:'Precio ofertado',number:'3',attr:'报价',content:'999 EUR'},
      {id:'unclassified',title:'Apuntes',number:'4',content:'Apuntes sin verificar'},
    ],
  };
  const handler = createWordExportHandler({
    convert: async ({outline, hasTemplate}) => {
      assert.equal(hasTemplate,false);
      return {bytes:await word(outline.map(node=>node.content).join(' ')),warnings:[]};
    },
    renderEnvelopeForm: async html => ({bytes:await word(html),warnings:[]}),
  });
  const result = await handler({language:'es',bidDocument:'spain-envelopes'}, {
    getPlanContext:async()=>snapshot,
    uploadArtifact:async (bytes, type) => {
      assert.equal(type,'application/zip');
      const archive = new AdmZip(bytes);
      assert.deepEqual(archive.getEntries().map(entry=>entry.entryName),[
        'Sobre A - Documentacion administrativa.docx',
        'Sobre B - Memoria tecnica.docx',
        'Sobre C - Oferta economica y criterios automaticos.docx',
      ]);
      const contents = archive.getEntries().map(entry=>new AdmZip(entry.getData()).readAsText('word/document.xml'));
      assert.match(contents[0],/DEUC/);
      assert.match(contents[0],/EXP-2026\/72/);
      assert.match(contents[1],/Método de las inspecciones/);
      assert.doesNotMatch(contents[1],/999 EUR|DEUC|Apuntes sin verificar/);
      assert.match(contents[2],/IVA/);
      assert.match(contents[2],/Criterios evaluables|criterios evaluables/);
      return {id:'zip'};
    },
  });
  assert.equal(result.artifactId,'zip');
});

test('renders real Word files for the Spanish envelopes and fills only the economic draft with EUR totals', {skip:process.env.SAVIA_TEST_OPENXML !== '1'}, async () => {
  const client = createRequire(new URL('../../client/package.json', import.meta.url));
  const AdmZip = client('adm-zip');
  const snapshot = {
    projectTitle:'Mantenimiento & mejoras', tenderReference:'47/2025', contractingAuthority:'Ayuntamiento de Noja',
    outline:[
      {id:'technical',attr:'技术',title:'Metodología',content_mode:'manual-fill',content:'Verificación de campo.'},
      {id:'manual',title:'Plan de trabajo',content_mode:'manual-fill',content:'Capítulo técnico redactado manualmente.'},
    ],
    economicOffer:{currency:'EUR',budget:'',items:[{id:'item',name:'Servicio',quantity:'2',price:'50.25',rate:'21',cost:'10'}]},
  };
  const result = await createWordExportHandler()({language:'es',bidDocument:'spain-envelopes',includeUnclassified:true}, {
    getPlanContext:async()=>snapshot,
    uploadArtifact:async (bytes, type) => {
      assert.equal(type,'application/zip');
      const archive = new AdmZip(bytes);
      assert.equal(archive.getEntries().length,3);
      const [admin,technical,economic] = archive.getEntries().map(entry=>new AdmZip(entry.getData()).readAsText('word/document.xml'));
      assert.match(admin,/47\/2025/);
      assert.match(admin,/Mantenimiento &amp; mejoras/);
      assert.match(technical,/Verificación de campo/);
      assert.match(technical,/Capítulo técnico redactado manualmente/);
      assert.doesNotMatch(technical,/100,50 EUR|121,61 EUR/);
      assert.match(economic,/100,50 EUR/);
      assert.match(economic,/21,11 EUR/);
      assert.match(economic,/121,61 EUR/);
      return {id:'generated-envelopes'};
    },
  });
  assert.equal(result.artifactId,'generated-envelopes');
});

test('exports only the technical roots and rejects a rendered Word above the pliego limit', async () => {
  const outline = [
    {id:'technical',title:'Metodología',number:'2',attr:'技术',content:'Método'},
    {id:'commercial',title:'Precio ofertado',number:'3',attr:'报价',content:'99 EUR'},
  ];
  const context = {
    getPlanContext:async()=>({outline,hasTemplate:true}),
    uploadArtifact:async()=>assert.fail('The oversized document must not be published'),
  };
  const handler = createWordExportHandler({
    convert:async ({outline:nodes,hasTemplate})=>{
      assert.deepEqual(nodes.map(({id,number})=>[id,number]),[['technical','1']]);
      assert.equal(hasTemplate,false);
      return {bytes:Buffer.from('word'),warnings:[]};
    },
    measurePages:async()=>26,
  });
  await assert.rejects(handler({language:'es',bidDocument:'technical',pageLimit:25},context), /26.*25/);
});

test('extracts only the official annex pages and ignores the contents page', async () => {
  const {createRequire}=await import('node:module');
  const client=createRequire(new URL('../../client/package.json',import.meta.url));
  const {PDFDocument}=client('pdf-lib');
  const {extractEconomicAnnex}=await import('../bid-document-export.mjs');
  const original=await PDFDocument.create();
  const text=[
    ['ANNEX 5 ........................ 4','ANNEX 6 ........................ 6'],
    ['ANNEX 4','MEMORIA TÉCNICA'],
    ['ANNEX 5','MODEL DE PROPOSTA ECONÒMICA'],
    ['Continuació del formulari'],
    ['ANNEX 6','CRITERIS D’ADJUDICACIÓ'],
  ];
  for (const [index,lines] of text.entries()) {
    original.addPage([560+index,800]).drawText(lines.join('\n'),{x:60,y:720,size:14,lineHeight:22});
  }
  const source=await original.save();
  // Warm the PDF worker with the parser used earlier in the same runner process.
  const {PDFParse}=client('pdf-parse');
  const parser=new PDFParse({data:new Uint8Array(source)});
  try { await parser.getText(); } finally { await parser.destroy(); }
  const result=await extractEconomicAnnex({language:'es',fileIds:['pcap'],economicAnnex:5},{
    getFileStream:async()=>({name:'PCAP.pdf',bytes:source}),
  });
  const annex=await PDFDocument.load(result.bytes);
  assert.equal(result.pageCount,2);
  assert.deepEqual(annex.getPages().map(page=>page.getWidth()),[562,563]);
});
