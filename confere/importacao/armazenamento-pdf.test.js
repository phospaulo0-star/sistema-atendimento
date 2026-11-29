'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {
  validarBufferPdf,
  criarArmazenamentoLocalPrivado,
  criarArmazenamentoS3,
  criarArmazenamentoPdf
} = require('./armazenamento-pdf');

test('valida assinatura PDF, limite e SHA-256 no servidor', () => {
  const pdf = Buffer.from('%PDF-1.7\\nconteudo de teste');
  assert.match(validarBufferPdf(pdf), /^[a-f0-9]{64}$/);
  assert.throws(() => validarBufferPdf(Buffer.from('nao e pdf')), e => e.codigo === 'PDF_INVALIDO');
});

test('salva, lê e remove PDF no armazenamento privado local', async () => {
  const diretorio = await fs.mkdtemp(path.join(os.tmpdir(), 'confere-pdf-'));
  const storage = criarArmazenamentoLocalPrivado({ diretorio });
  const pdf = Buffer.from('%PDF-1.7\\nconteudo de teste');
  try {
    const salvo = await storage.salvar({ chave: 'batch_123', buffer: pdf });
    assert.equal(salvo.hashArquivoSha256, validarBufferPdf(pdf));
    assert.deepEqual((await storage.ler('batch_123')).buffer, pdf);
    await storage.remover('batch_123');
    await assert.rejects(storage.ler('batch_123'), e => e.codigo === 'ARQUIVO_NAO_ENCONTRADO');
  } finally {
    await fs.rm(diretorio, { recursive: true, force: true });
  }
});

test('rejeita tentativa de path traversal no armazenamento local', async () => {
  const storage = criarArmazenamentoLocalPrivado({ diretorio: os.tmpdir() });
  await assert.rejects(storage.ler('../segredo'), e => e.codigo === 'IDENTIFICADOR_INVALIDO');
});

test('bloqueia filesystem efêmero no Render e aceita volume /var/data', () => {
  const anterior = process.env.RENDER;
  process.env.RENDER = 'true';
  try {
    assert.throws(() => criarArmazenamentoLocalPrivado({ diretorio: '/opt/render/project/src/tmp' }),
      e => e.codigo === 'ARMAZENAMENTO_PERSISTENTE_NAO_CONFIGURADO' && e.statusHttp === 503);
    assert.doesNotThrow(() => criarArmazenamentoLocalPrivado({ diretorio: '/var/data/confere-pdf' }));
  } finally {
    if (anterior === undefined) delete process.env.RENDER;
    else process.env.RENDER = anterior;
  }
});

test('adaptador S3 usa bucket privado, região SP, criptografia e chave isolada', async () => {
  const pdf = Buffer.from('%PDF-1.7\\nconteudo sintetico');
  const chamadas = [];
  class PutObjectCommand { constructor(input) { this.input = input; } }
  class GetObjectCommand { constructor(input) { this.input = input; } }
  class DeleteObjectCommand { constructor(input) { this.input = input; } }
  const client = {
    async send(command) {
      chamadas.push(command);
      if (command instanceof GetObjectCommand) return { Body: pdf, ContentLength: pdf.length };
      return {};
    }
  };
  const storage = criarArmazenamentoS3({
    bucket: 'confere-pdfs-privados',
    regiao: 'sa-east-1',
    prefixo: 'confere/originais',
    client,
    comandos: { PutObjectCommand, GetObjectCommand, DeleteObjectCommand }
  });

  const salvo = await storage.salvar({ chave: 'f8b7a2c1-uuid', buffer: pdf });
  assert.equal(salvo.hashArquivoSha256, validarBufferPdf(pdf));
  assert.equal(chamadas[0].input.Bucket, 'confere-pdfs-privados');
  assert.equal(chamadas[0].input.Key, 'confere/originais/f8b7a2c1-uuid.pdf');
  assert.equal(chamadas[0].input.ServerSideEncryption, 'AES256');
  assert.equal(chamadas[0].input.ContentType, 'application/pdf');
  assert.equal(chamadas[0].input.ACL, undefined);
  assert.deepEqual((await storage.ler('f8b7a2c1-uuid')).buffer, pdf);
  await storage.remover('f8b7a2c1-uuid');
  assert.equal(chamadas[2].input.Key, 'confere/originais/f8b7a2c1-uuid.pdf');
});

test('adaptador S3 rejeita bucket, região, endpoint sem TLS e prefixo inseguro', () => {
  assert.throws(() => criarArmazenamentoS3({ bucket: '', regiao: 'sa-east-1', client: {}, comandos: {} }),
    e => e.codigo === 'S3_BUCKET_INVALIDO');
  assert.throws(() => criarArmazenamentoS3({ bucket: 'confere-pdfs-privados', regiao: 'us-east-1', client: {}, comandos: {} }),
    e => e.codigo === 'S3_REGIAO_NAO_PERMITIDA');
  assert.throws(() => criarArmazenamentoS3({
    bucket: 'confere-pdfs-privados', regiao: 'sa-east-1',
    endpoint: 'http://storage.exemplo', client: {}, comandos: {}
  }), e => e.codigo === 'S3_ENDPOINT_SEM_TLS');
  assert.throws(() => criarArmazenamentoS3({
    bucket: 'confere-pdfs-privados', regiao: 'sa-east-1',
    prefixo: 'confere/../publico', client: {}, comandos: {}
  }), e => e.codigo === 'S3_PREFIXO_INVALIDO');
});

test('S3 não habilita upload sem bucket, região e liberação READY', () => {
  const anteriores = {
    backend: process.env.CONFERE_PDF_STORAGE,
    bucket: process.env.CONFERE_PDF_S3_BUCKET,
    regiao: process.env.CONFERE_PDF_S3_REGION,
    pronto: process.env.CONFERE_PDF_S3_READY
  };
  try {
    process.env.CONFERE_PDF_STORAGE = 's3';
    process.env.CONFERE_PDF_S3_BUCKET = 'confere-pdfs-privados';
    process.env.CONFERE_PDF_S3_REGION = 'sa-east-1';
    delete process.env.CONFERE_PDF_S3_READY;
    assert.equal(criarArmazenamentoPdf(), null);
  } finally {
    for (const [chave, valor] of Object.entries({
      CONFERE_PDF_STORAGE: anteriores.backend,
      CONFERE_PDF_S3_BUCKET: anteriores.bucket,
      CONFERE_PDF_S3_REGION: anteriores.regiao,
      CONFERE_PDF_S3_READY: anteriores.pronto
    })) {
      if (valor === undefined) delete process.env[chave];
      else process.env[chave] = valor;
    }
  }
});

test('Supabase permanece bloqueado sem configuração completa e READY', () => {
  const keys = ['CONFERE_PDF_STORAGE', 'CONFERE_SUPABASE_STORAGE_BUCKET', 'CONFERE_SUPABASE_STORAGE_READY'];
  const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  try {
    process.env.CONFERE_PDF_STORAGE = 'supabase';
    process.env.CONFERE_SUPABASE_STORAGE_BUCKET = 'confere-pdfs-testes';
    delete process.env.CONFERE_SUPABASE_STORAGE_READY;
    assert.equal(criarArmazenamentoPdf(), null);
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
});
