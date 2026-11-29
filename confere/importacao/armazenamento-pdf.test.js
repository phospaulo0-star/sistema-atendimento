'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { validarBufferPdf, criarArmazenamentoLocalPrivado, ArmazenamentoPdfError } = require('./armazenamento-pdf');

test('valida assinatura PDF, limite e SHA-256 no servidor', () => {
  const pdf = Buffer.from('%PDF-1.7\nconteudo de teste');
  assert.match(validarBufferPdf(pdf), /^[a-f0-9]{64}$/);
  assert.throws(() => validarBufferPdf(Buffer.from('nao e pdf')), e => e.codigo === 'PDF_INVALIDO');
});

test('salva, lê e remove PDF no armazenamento privado', async () => {
  const diretorio = await fs.mkdtemp(path.join(os.tmpdir(), 'confere-pdf-'));
  const storage = criarArmazenamentoLocalPrivado({ diretorio });
  const pdf = Buffer.from('%PDF-1.7\nconteudo de teste');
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

test('rejeita tentativa de path traversal', async () => {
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
