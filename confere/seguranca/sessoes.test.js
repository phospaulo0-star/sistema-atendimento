'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sessoes = require('./sessoes');

test('token de sessão é aleatório e somente o hash é usado nas consultas', async () => {
  const chamadas = [];
  const pool = {
    async query(sql, params) {
      chamadas.push({ sql, params });
      if (sql.includes('INSERT INTO confere.sessoes')) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    }
  };
  const service = sessoes.criarServicoSessoes({ pool });
  const token = await service.criar({ usuarioId: 'uuid-teste' });

  assert.equal(typeof token, 'string');
  assert.ok(token.length >= 40);
  assert.notEqual(chamadas[0].params[1], token);
  assert.equal(chamadas[0].params[1], sessoes.hashToken(token));
  assert.match(chamadas[0].sql, /expira_em\)\s*SELECT[\s\S]*NULL/i);
});

test('sessão persistente não tem expiração automática e rejeita token inválido', async () => {
  const pool = { async query() { return { rows: [], rowCount: 0 }; } };
  const service = sessoes.criarServicoSessoes({ pool });
  assert.equal(await service.buscar('curto'), null);
  assert.equal(await service.revogar('curto'), false);
});

test('cookie é HttpOnly, Secure, SameSite=Lax e persistente', () => {
  const options = sessoes.cookieOptions(true);
  assert.equal(options.httpOnly, true);
  assert.equal(options.secure, true);
  assert.equal(options.sameSite, 'lax');
  assert.equal(options.path, '/');
  assert.ok(options.maxAge > 0);
  assert.ok(options.maxAge >= 9 * 365 * 24 * 60 * 60 * 1000);
});

test('leitura do cookie lida com vários cookies e caracteres codificados', () => {
  assert.equal(
    sessoes.lerCookie('tema=escuro; confere_sid=abc%2F123; outro=x'),
    'abc/123'
  );
  assert.equal(sessoes.lerCookie('tema=escuro'), null);
  assert.equal(sessoes.lerCookie(undefined), null);
});

test('revogação encerra apenas a sessão indicada', async () => {
  let sqlRecebido = '';
  let parametros;
  const pool = {
    async query(sql, params) {
      sqlRecebido = sql;
      parametros = params;
      return { rows: [{ id: 'sessao' }], rowCount: 1 };
    }
  };
  const service = sessoes.criarServicoSessoes({ pool });
  assert.equal(await service.revogar('x'.repeat(48)), true);
  assert.match(sqlRecebido, /revogada_em = \$2/);
  assert.equal(parametros[0], sessoes.hashToken('x'.repeat(48)));
  assert.equal(parametros[2], 'LOGOUT_USUARIO');
});
