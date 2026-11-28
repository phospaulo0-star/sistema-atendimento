'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarRouterAdministracao } = require('./rotas-administracao');

function criarHarness({ falharRevogacao = false } = {}) {
  const rotas = new Map();
  const chamadas = [];
  let liberado = false;
  const client = {
    async query(sql, params) {
      chamadas.push({ sql, params });
      if (sql === 'UPDATE confere.usuarios SET senha_hash = $2, updated_at = now() WHERE id = $1 AND ativo = TRUE RETURNING id'
          || sql === 'UPDATE confere.usuarios SET ativo = FALSE, updated_at = now() WHERE id = $1 AND ativo = TRUE RETURNING id') {
        return { rows: [{ id: 'usuario-alvo' }], rowCount: 1 };
      }
      if (sql.includes('UPDATE confere.sessoes')) {
        if (falharRevogacao) throw new Error('falha simulada ao revogar');
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() { liberado = true; }
  };
  const pool = {
    async connect() { return client; },
    async query() { throw new Error('A rota deveria usar a mesma conexão transacional.'); }
  };
  const express = {
    Router() {
      return {
        get(path, ...handlers) { rotas.set('GET ' + path, handlers); },
        post(path, ...handlers) { rotas.set('POST ' + path, handlers); }
      };
    }
  };
  const sessoes = { buscar: async () => null };
  criarRouterAdministracao({ express, pool, sessoes, appOrigin: 'https://confere.exemplo.gov.br' });
  return {
    chamadas,
    foiLiberado: () => liberado,
    handler: (path) => rotas.get('POST ' + path).at(-1)
  };
}

function criarResposta() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; }
  };
}

for (const caso of [
  {
    nome: 'troca de senha',
    rota: '/users/:id/reset-password',
    body: { novaSenha: 'Senha nova segura 2026!' },
    sqlFinal: 'TROCA_SENHA_ADMIN'
  },
  {
    nome: 'desativação de usuário',
    rota: '/users/:id/deactivate',
    body: {},
    sqlFinal: 'USUARIO_DESATIVADO'
  }
]) {
  test(caso.nome + ' revoga sessões na mesma transação', async () => {
    const h = criarHarness();
    const req = {
      params: { id: 'usuario-alvo' },
      body: caso.body,
      auth: { user: { id: 'administrador' } }
    };
    const res = criarResposta();
    let erro;
    await h.handler(caso.rota)(req, res, (e) => { erro = e; });

    assert.equal(erro, undefined);
    assert.equal(res.body?.ok, true);
    assert.equal(h.chamadas[0].sql, 'BEGIN');
    assert.ok(h.chamadas.some((x) => x.sql.includes('UPDATE confere.usuarios')));
    assert.ok(h.chamadas.some((x) => x.sql.includes('UPDATE confere.sessoes') && x.sql.includes(caso.sqlFinal)));
    assert.equal(h.chamadas.at(-1).sql, 'COMMIT');
    assert.equal(h.foiLiberado(), true);
  });

  test(caso.nome + ' desfaz a alteração se a revogação de sessões falhar', async () => {
    const h = criarHarness({ falharRevogacao: true });
    const req = {
      params: { id: 'usuario-alvo' },
      body: caso.body,
      auth: { user: { id: 'administrador' } }
    };
    const res = criarResposta();
    let erro;
    await h.handler(caso.rota)(req, res, (e) => { erro = e; });

    assert.match(erro?.message || '', /falha simulada/);
    assert.ok(h.chamadas.some((x) => x.sql === 'ROLLBACK'));
    assert.equal(h.chamadas.some((x) => x.sql === 'COMMIT'), false);
    assert.equal(h.foiLiberado(), true);
  });
}
