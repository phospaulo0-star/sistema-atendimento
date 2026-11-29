'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { criarRouterImportacaoPdf } = require('./rotas-importacao-pdf');

function criarPool() {
  const chamadas = [];
  const client = {
    async query(sql, values) {
      chamadas.push({ sql, values });
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM confere.areas') && sql.includes('FOR UPDATE')) {
        return { rows: [{ id: 'area-1', conta_codigo: 'A', ativa: true }], rowCount: 1 };
      }
      if (sql.includes('FROM confere.usuarios u')) return { rows: [{ id: 'user-1' }], rowCount: 1 };
      if (sql.includes('UPDATE confere.importacoes')) return { rows: [], rowCount: 1 };
      if (sql.includes('INSERT INTO confere.importacoes')) {
        return { rows: [{
          id: values[0], area_id: values[1], status: 'RECEBIDA',
          arquivo_hash_sha256: values[3], criado_em: '2026-11-28T00:00:00Z'
        }], rowCount: 1 };
      }
      throw new Error('SQL não esperado: ' + sql);
    },
    release() {}
  };
  return {
    chamadas,
    async query(sql) {
      chamadas.push({ sql });
      if (sql.includes('FROM confere.areas')) {
        return { rows: [{ id: 'area-1', conta_codigo: 'A', ativa: true }], rowCount: 1 };
      }
      throw new Error('SQL não esperado no pool: ' + sql);
    },
    async connect() { return client; }
  };
}

function criarApp({ armazenamento, senhaDiaria = true, sessaoAtiva = true } = {}) {
  const pool = criarPool();
  const sessoes = {
    async buscar(token) {
      if (token !== 'x'.repeat(43) || !sessaoAtiva) return null;
      return {
        sessaoId: 'session-1',
        user: { id: 'user-1', ativo: true, perfil: 'RESPONSAVEL_AREA', areas: ['area-1'], contas: ['A'] }
      };
    }
  };
  const servicoSenhasDiarias = {
    async exigirValidacao(args) {
      assert.deepEqual(args, { sessaoId: 'session-1', contaCodigo: 'A' });
      return senhaDiaria;
    }
  };
  const app = express();
  app.use('/imports', criarRouterImportacaoPdf({
    express, pool, sessoes, servicoSenhasDiarias,
    armazenamento: armazenamento === undefined ? {
      async salvar({ chave, buffer }) { return { chave, tamanhoBytes: buffer.length }; },
      async remover() {}
    } : armazenamento
  }));
  app.use((error, _req, res, _next) => {
    res.status(error.statusHttp || 500).json({ erro: error.codigo || 'ERRO_INTERNO' });
  });
  return { app, pool };
}

async function requisitar(app, { token = 'x'.repeat(43), body = Buffer.from('%PDF-1.7\nteste'), area = 'area-1' } = {}) {
  const server = app.listen(0);
  try {
    const address = server.address();
    const response = await fetch(`http://127.0.0.1:${address.port}/imports/upload?areaId=${area}`, {
      method: 'POST',
      headers: { cookie: `confere_sid=${token}`, 'content-type': 'application/pdf' },
      body
    });
    return { status: response.status, json: await response.json() };
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('nega upload sem sessão autenticada', async () => {
  const { app } = criarApp({ sessaoAtiva: false });
  const r = await requisitar(app);
  assert.equal(r.status, 401);
  assert.equal(r.json.erro, 'SESSAO_NAO_AUTENTICADA');
});

test('desabilita upload sem armazenamento privado persistente', async () => {
  const { app } = criarApp({ armazenamento: null });
  const r = await requisitar(app);
  assert.equal(r.status, 503);
  assert.equal(r.json.erro, 'ARMAZENAMENTO_PDF_NAO_CONFIGURADO');
});

test('nega usuário sem autorização para a área', async () => {
  const { app } = criarApp();
  const r = await requisitar(app, { area: 'area-2' });
  assert.equal(r.status, 403);
  assert.equal(r.json.erro, 'SEM_PERMISSAO_INICIAR_IMPORTACAO');
});

test('exige senha diária da conta vinculada à área', async () => {
  const { app } = criarApp({ senhaDiaria: false });
  const r = await requisitar(app);
  assert.equal(r.status, 403);
  assert.equal(r.json.erro, 'SENHA_DIARIA_NAO_VALIDADA');
});

test('cria lote, persiste PDF privado e retorna metadados mínimos', async () => {
  const { app, pool } = criarApp();
  const r = await requisitar(app);
  assert.equal(r.status, 201);
  assert.equal(r.json.importacao.status, 'RECEBIDA');
  assert.match(r.json.importacao.hashArquivoSha256, /^[a-f0-9]{64}$/);
  assert.equal(pool.chamadas.some(c => c.sql === 'COMMIT'), true);
  assert.equal(JSON.stringify(r.json).includes('registrosExtraidos'), false);
});

test('rejeita conteúdo que não tenha assinatura PDF', async () => {
  const { app } = criarApp();
  const r = await requisitar(app, { body: Buffer.from('arquivo de texto') });
  assert.equal(r.status, 400);
  assert.equal(r.json.erro, 'PDF_INVALIDO');
});
