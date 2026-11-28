'use strict';

const express = require('express');
const path = require('node:path');
const { getConferePool } = require('./database/pool');
const { criarServicoSessoes } = require('./seguranca/sessoes');
const { criarRouterAuth } = require('./seguranca/rotas-auth');
const { criarServicoSenhasDiarias } = require('./seguranca/senhas-diarias');
const { criarRouterSenhaDiaria } = require('./seguranca/rotas-senha-diaria');
const { criarRouterAdministracao } = require('./seguranca/rotas-administracao');

function criarAplicacaoConfere({ pool = getConferePool() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '20kb', strict: true }));
  app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', etag: true, maxAge: '5m' }));

  const sessoes = criarServicoSessoes({ pool });
  const senhasDiarias = criarServicoSenhasDiarias({ pool });
  app.use('/auth', criarRouterAuth({
    express,
    pool,
    sessoes,
    appOrigin: process.env.CONFERE_APP_ORIGIN,
    segredoRateLimit: process.env.CONFERE_RATE_LIMIT_SECRET
  }));

  app.use('/admin', criarRouterAdministracao({
    express,
    pool,
    sessoes,
    appOrigin: process.env.CONFERE_APP_ORIGIN
  }));

  app.use('/daily-password', criarRouterSenhaDiaria({
    express,
    pool,
    sessoes,
    servico: senhasDiarias,
    appOrigin: process.env.CONFERE_APP_ORIGIN
  }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, modulo: 'CONFERE', autenticacao: 'isolada' });
  });

  app.use((error, _req, res, _next) => {
    // Não devolver SQL, stack trace, parâmetros, credenciais ou tokens ao cliente.
    console.error('[CONFERE][HTTP] Falha interna:', error?.message || 'erro desconhecido');
    res.status(500).json({ ok: false, erro: 'ERRO_INTERNO' });
  });

  return app;
}

if (require.main === module) {
  const porta = Number(process.env.CONFERE_PORT || process.env.PORT || 3100);
  const app = criarAplicacaoConfere();
  app.listen(porta, '0.0.0.0', () => {
    console.log(`CONFERE isolado ouvindo na porta ${porta}`);
  });
}

module.exports = { criarAplicacaoConfere };
