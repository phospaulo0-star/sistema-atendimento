'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { gerarHashSenha } = require('./senhas-pessoais');
const { criarRouterAuth } = require('./rotas-auth');
const { criarRouterSenhaDiaria, criarMiddlewareSenhaDiaria } = require('./rotas-senha-diaria');

function criarExpressFalso() {
  return {
    Router() {
      const rotas = new Map();
      return {
        rotas,
        get(caminho, ...handlers) { rotas.set('GET ' + caminho, handlers); },
        post(caminho, ...handlers) { rotas.set('POST ' + caminho, handlers); }
      };
    }
  };
}

function criarResposta() {
  return {
    statusCode: 200,
    body: null,
    cookies: [],
    cleared: [],
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    cookie(nome, valor, opcoes) { this.cookies.push({ nome, valor, opcoes }); return this; },
    clearCookie(nome, opcoes) { this.cleared.push({ nome, opcoes }); return this; }
  };
}

async function executar(handlers, req, res) {
  let erro;
  async function passo(indice) {
    if (indice >= handlers.length) return;
    let chamado = false;
    await handlers[indice](req, res, async (e) => {
      chamado = true;
      if (e) { erro = e; return; }
      await passo(indice + 1);
    });
    // Um handler terminal não chama next(); isso é esperado.
    return chamado;
  }
  await passo(0);
  if (erro) throw erro;
  return res;
}

test('fluxo de login, restauração de sessão e logout', async () => {
  const express = criarExpressFalso();
  const senhaHash = await gerarHashSenha('Senha pessoal segura 2026!');
  const chamadas = [];
  const pool = {
    async query(sql, params) {
      chamadas.push({ sql, params });
      if (sql.includes('FROM confere.tentativas_login')) return { rows: [], rowCount: 0 };
      if (sql.includes('FROM confere.usuarios')) {
        return { rows: [{ id: 'usuario-1', senha_hash: senhaHash, ativo: true }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
  };
  let tokenCriado = null;
  let tokenRevogado = null;
  const sessoes = {
    async criar(dados) { assert.equal(dados.usuarioId, 'usuario-1'); tokenCriado = 't'.repeat(48); return tokenCriado; },
    async buscar(token) {
      if (token !== tokenCriado || token === tokenRevogado) return null;
      return { sessaoId: 'sessao-1', user: { id: 'usuario-1', login: 'chefe.a', perfil: 'CHEFE', ativo: true, contas: ['A','B','C','D','VIRTUAL'] } };
    },
    async revogar(token, motivo) { tokenRevogado = token; assert.equal(motivo, 'LOGOUT_USUARIO'); return true; }
  };
  const router = criarRouterAuth({
    express, pool, sessoes,
    appOrigin: 'https://confere.exemplo.gov.br',
    segredoRateLimit: 'r'.repeat(48)
  });
  const reqLogin = {
    body: { login: 'Chefe.A', senha: 'Senha pessoal segura 2026!' },
    ip: '192.0.2.10',
    headers: {},
    get(nome) {
      return nome === 'origin' ? 'https://confere.exemplo.gov.br'
        : nome === 'user-agent' ? 'Teste automatizado' : undefined;
    }
  };
  const login = await executar(router.rotas.get('POST /login'), reqLogin, criarResposta());
  assert.equal(login.body.ok, true);
  assert.equal(login.body.senhaDiariaNecessaria, true);
  assert.equal(login.cookies.length, 1);
  assert.equal(login.cookies[0].nome, 'confere_sid');
  assert.equal(login.cookies[0].valor, tokenCriado);
  assert.equal(login.cookies[0].opcoes.httpOnly, true);
  assert.equal(login.cookies[0].opcoes.secure, true);
  assert.ok(chamadas.some((x) => x.sql.includes('DELETE FROM confere.tentativas_login')));

  const reqMe = {
    headers: { cookie: 'confere_sid=' + tokenCriado },
    get() { return undefined; }
  };
  const me = await executar(router.rotas.get('GET /me'), reqMe, criarResposta());
  assert.equal(me.body.ok, true);
  assert.equal(me.body.usuario.login, 'chefe.a');
  assert.equal(me.body.mutacoesLiberadas, false);
  assert.equal(me.cookies[0].valor, tokenCriado);

  const reqLogout = {
    headers: { cookie: 'confere_sid=' + tokenCriado },
    get(nome) { return nome === 'origin' ? 'https://confere.exemplo.gov.br' : undefined; }
  };
  const logout = await executar(router.rotas.get('POST /logout'), reqLogout, criarResposta());
  assert.equal(logout.body.ok, true);
  assert.equal(tokenRevogado, tokenCriado);
  assert.equal(logout.cleared[0].nome, 'confere_sid');
});

test('login bloqueia origem não autorizada antes de consultar credenciais', async () => {
  const express = criarExpressFalso();
  let consultas = 0;
  const router = criarRouterAuth({
    express,
    pool: { async query() { consultas++; return { rows: [], rowCount: 0 }; } },
    sessoes: { async criar() {}, async buscar() {}, async revogar() {} },
    appOrigin: 'https://confere.exemplo.gov.br',
    segredoRateLimit: 'r'.repeat(48)
  });
  const res = await executar(router.rotas.get('POST /login'), {
    body: { login: 'alguem', senha: 'senha' }, ip: '192.0.2.11',
    headers: {}, get() { return 'https://origem-falsa.exemplo'; }
  }, criarResposta());
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.erro, 'ORIGEM_NAO_PERMITIDA');
  assert.equal(consultas, 0);
});

test('senha diária só libera conta autorizada e registra validação na sessão', async () => {
  const express = criarExpressFalso();
  const chamadas = [];
  const usuario = { id: 'u1', login: 'responsavel.c', perfil: 'RESPONSAVEL_AREA', ativo: true, contas: ['C'] };
  const sessoes = {
    async buscar(token) {
      return token === 's'.repeat(48) ? { sessaoId: 'sessao-c', user: usuario } : null;
    }
  };
  const servico = {
    async validar(dados) { chamadas.push(dados); return dados.senha === 'SenhaDiariaC!'; },
    async gerar() { throw new Error('não esperado'); }
  };
  const router = criarRouterSenhaDiaria({
    express, pool: {}, sessoes, servico,
    appOrigin: 'https://confere.exemplo.gov.br'
  });
  const base = {
    headers: { cookie: 'confere_sid=' + 's'.repeat(48) },
    get(nome) { return nome === 'origin' ? 'https://confere.exemplo.gov.br' : undefined; }
  };
  const negada = await executar(router.rotas.get('POST /validate'), {
    ...base, body: { contaCodigo: 'A', senha: 'SenhaDiariaC!' }
  }, criarResposta());
  assert.equal(negada.statusCode, 403);
  assert.equal(negada.body.erro, 'SEM_ACESSO_A_CONTA');
  assert.equal(chamadas.length, 0);

  const aceita = await executar(router.rotas.get('POST /validate'), {
    ...base, body: { contaCodigo: 'C', senha: 'SenhaDiariaC!' }
  }, criarResposta());
  assert.equal(aceita.body.ok, true);
  assert.equal(aceita.body.mutacoesLiberadas, true);
  assert.deepEqual(chamadas, [{
    contaCodigo: 'C', senha: 'SenhaDiariaC!', sessaoId: 'sessao-c'
  }]);
});

test('geração da senha diária fica restrita aos perfis gestores', async () => {
  const express = criarExpressFalso();
  const sessoes = {
    async buscar() {
      return { sessaoId: 'sessao-1', user: { id: 'u1', perfil: 'RESPONSAVEL_AREA', ativo: true, contas: ['A'] } };
    }
  };
  const servico = { async gerar() { throw new Error('não deveria gerar'); }, async validar() { return false; } };
  const router = criarRouterSenhaDiaria({
    express, pool: {}, sessoes, servico,
    appOrigin: 'https://confere.exemplo.gov.br'
  });
  const res = await executar(router.rotas.get('POST /generate'), {
    headers: { cookie: 'confere_sid=' + 's'.repeat(48) },
    body: { contaCodigo: 'A' },
    get(nome) { return nome === 'origin' ? 'https://confere.exemplo.gov.br' : undefined; }
  }, criarResposta());
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.erro, 'SEM_PERMISSAO_GERAR_SENHA_DIARIA');
});


test('middleware impede alterações sem senha diária validada e libera somente a conta conferida', async () => {
  const usuario = { id: 'u1', perfil: 'RESPONSAVEL_AREA', ativo: true, contas: ['B'] };
  let validacao = false;
  const middleware = criarMiddlewareSenhaDiaria({
    servico: { async exigirValidacao({ sessaoId, contaCodigo }) {
      assert.equal(sessaoId, 'sessao-b');
      assert.equal(contaCodigo, 'B');
      return validacao;
    } },
    contaResolver: async () => 'B'
  });
  const req = { auth: { user: usuario, sessionId: 'sessao-b' } };
  const res = criarResposta();
  let avancou = false;
  await middleware(req, res, () => { avancou = true; });
  assert.equal(res.statusCode, 403);
  assert.equal(res.body.erro, 'SENHA_DIARIA_NAO_VALIDADA');
  assert.equal(avancou, false);

  validacao = true;
  const resLiberada = criarResposta();
  await middleware(req, resLiberada, () => { avancou = true; });
  assert.equal(avancou, true);
  assert.equal(req.confere.contaCodigo, 'B');
});
