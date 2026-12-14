'use strict';

const express = require('express');
const path = require('node:path');
const { getConferePool } = require('./database/pool');
const { criarServicoSessoes } = require('./seguranca/sessoes');
const { criarRouterAuth } = require('./seguranca/rotas-auth');
const { criarServicoSenhasDiarias } = require('./seguranca/senhas-diarias');
const { criarRouterSenhaDiaria } = require('./seguranca/rotas-senha-diaria');
const { criarRouterAdministracao } = require('./seguranca/rotas-administracao');
const { criarPrimeiroAdmin } = require('./scripts/criar-primeiro-admin');
const { criarArmazenamentoPdf } = require('./importacao/armazenamento-pdf');
const { criarRouterImportacaoPdf } = require('./importacao/rotas-importacao-pdf');

function criarAplicacaoConfere({ pool = getConferePool(), armazenamentoPdf = criarArmazenamentoPdf() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '20kb', strict: true }));
  app.use(express.static(path.join(__dirname, 'public'), { index: 'index.html', etag: true, maxAge: '5m' }));

  const sessoes = criarServicoSessoes({ pool });
  const senhasDiarias = criarServicoSenhasDiarias({ pool });
  app.get('/auth/supabase-config', (_req, res) => {
    const url = process.env.CONFERE_SUPABASE_URL;
    const chave = process.env.CONFERE_SUPABASE_PUBLISHABLE_KEY;
    res.set('Cache-Control', 'no-store');
    if (!url || !chave) {
      return res.status(503).json({ ok: false, erro: 'RECUPERACAO_NAO_CONFIGURADA' });
    }
    return res.json({ ok: true, url, chave });
  });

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

  app.use('/imports', criarRouterImportacaoPdf({
    express,
    pool,
    sessoes,
    servicoSenhasDiarias: senhasDiarias,
    armazenamento: armazenamentoPdf
  }));

  app.get('/health', (_req, res) => {
    res.json({ ok: true, modulo: 'CONFERE', autenticacao: 'isolada' });
  });

  app.use((error, _req, res, _next) => {
    const status = Number.isInteger(error?.statusHttp) ? error.statusHttp
      : Number.isInteger(error?.status) && error.status < 500 ? error.status : 500;
    if (status >= 500) {
      // Não devolver SQL, stack trace, parâmetros, credenciais, tokens ou conteúdo PDF.
      console.error('[CONFERE][HTTP] Falha interna:', error?.message || 'erro desconhecido');
    }
    return res.status(status).json({
      ok: false,
      erro: error?.codigo || (status === 413 ? 'PDF_MUITO_GRANDE' : 'ERRO_INTERNO'),
      ...(status < 500 && error?.message ? { mensagem: error.message } : {})
    });
  });

  return app;
}

async function iniciarServidor() {
  const pool = getConferePool();
  const valoresBootstrap = [
    process.env.CONFERE_BOOTSTRAP_LOGIN,
    process.env.CONFERE_BOOTSTRAP_NOME,
    process.env.CONFERE_BOOTSTRAP_SENHA
  ];
  const bootstrapConfigurado = valoresBootstrap.some((valor) => String(valor || '').length > 0);

  if (bootstrapConfigurado) {
    try {
      const resultado = await criarPrimeiroAdmin({
        pool,
        login: valoresBootstrap[0],
        nome: valoresBootstrap[1],
        senha: valoresBootstrap[2]
      });
      if (resultado.criado) {
        console.log('[CONFERE] Primeiro administrador provisionado. Remova as variáveis temporárias de bootstrap.');
      } else {
        console.log('[CONFERE] Bootstrap ignorado: já existe usuário cadastrado.');
      }
    } catch (error) {
      // O serviço permanece disponível; nenhum segredo é registrado.
      console.error('[CONFERE] Não foi possível concluir o bootstrap:', error?.message || 'erro desconhecido');
    }
  }

  const porta = Number(process.env.CONFERE_PORT || process.env.PORT || 3100);
  const app = criarAplicacaoConfere({ pool });
  app.listen(porta, '0.0.0.0', () => {
    console.log(`CONFERE isolado ouvindo na porta ${porta}`);
  });
}

if (require.main === module) {
  iniciarServidor().catch((error) => {
    console.error('[CONFERE] Falha ao iniciar servidor:', error?.message || 'erro desconhecido');
    process.exitCode = 1;
  });
}

module.exports = { criarAplicacaoConfere, iniciarServidor };
