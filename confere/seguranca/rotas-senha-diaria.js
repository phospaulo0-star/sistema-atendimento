'use strict';

const { criarMiddlewareSessao } = require('./sessoes');
const { podeOperarConta, PERFIS_GERADORES, CONTAS } = require('./senhas-diarias');

function criarRouterSenhaDiaria({ express, pool, sessoes, servico, appOrigin }) {
  const router = express.Router();
  const sessaoMiddleware = criarMiddlewareSessao(sessoes);

  function origem(req, res, next) {
    try {
      const recebida = new URL(req.get('origin') || '');
      const autorizada = new URL(appOrigin || '');
      if (recebida.origin !== autorizada.origin) {
        return res.status(403).json({ ok: false, erro: 'ORIGEM_NAO_PERMITIDA' });
      }
      return next();
    } catch {
      return res.status(403).json({ ok: false, erro: 'ORIGEM_NAO_PERMITIDA' });
    }
  }

  function autenticado(req, res, next) {
    if (!req.auth?.user || !req.auth?.sessionId) {
      return res.status(401).json({ ok: false, erro: 'SESSAO_NAO_AUTENTICADA' });
    }
    return next();
  }

  router.get('/status', sessaoMiddleware, autenticado, async (req, res, next) => {
    try {
      const contaCodigo = String(req.query?.contaCodigo || '');
      if (!podeOperarConta(req.auth.user, contaCodigo)) {
        return res.status(403).json({ ok: false, erro: 'SEM_ACESSO_A_CONTA' });
      }
      const validada = await servico.exigirValidacao({
        sessaoId: req.auth.sessionId,
        contaCodigo
      });
      return res.json({ ok: true, contaCodigo, validada });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/generate', origem, sessaoMiddleware, autenticado, async (req, res, next) => {
    try {
      const usuario = req.auth.user;
      if (!PERFIS_GERADORES.has(usuario.perfil)) {
        return res.status(403).json({ ok: false, erro: 'SEM_PERMISSAO_GERAR_SENHA_DIARIA' });
      }
      const contaCodigo = req.body?.contaCodigo;
      if (!CONTAS.includes(contaCodigo)) {
        return res.status(400).json({ ok: false, erro: 'CONTA_INVALIDA' });
      }
      const resultado = await servico.gerar({
        contaCodigo,
        usuarioId: usuario.id,
        perfil: usuario.perfil
      });
      // A senha em texto claro é exibida somente nesta resposta; não é persistida em log.
      return res.status(201).json({
        ok: true,
        contaCodigo,
        senha: resultado.senha,
        validFrom: resultado.validFrom,
        validUntil: resultado.validUntil,
        aviso: 'Copie e distribua por canal seguro. Esta senha não será exibida novamente.'
      });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/validate', origem, sessaoMiddleware, autenticado, async (req, res, next) => {
    try {
      const usuario = req.auth.user;
      const contaCodigo = req.body?.contaCodigo;
      const senha = req.body?.senha;
      if (!podeOperarConta(usuario, contaCodigo)) {
        return res.status(403).json({ ok: false, erro: 'SEM_ACESSO_A_CONTA' });
      }
      const ok = await servico.validar({
        contaCodigo,
        senha,
        sessaoId: req.auth.sessionId
      });
      if (!ok) {
        return res.status(401).json({ ok: false, erro: 'SENHA_DIARIA_INVALIDA_OU_VENCIDA' });
      }
      return res.json({ ok: true, contaCodigo, mutacoesLiberadas: true });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

function criarMiddlewareSenhaDiaria({ servico, contaResolver }) {
  return async function exigirSenhaDiaria(req, res, next) {
    try {
      if (!req.auth?.user || !req.auth?.sessionId) {
        return res.status(401).json({ ok: false, erro: 'SESSAO_NAO_AUTENTICADA' });
      }
      const contaCodigo = await contaResolver(req);
      if (!contaCodigo || !podeOperarConta(req.auth.user, contaCodigo)) {
        return res.status(403).json({ ok: false, erro: 'SEM_ACESSO_A_CONTA' });
      }
      const validada = await servico.exigirValidacao({
        sessaoId: req.auth.sessionId,
        contaCodigo
      });
      if (!validada) {
        return res.status(403).json({ ok: false, erro: 'SENHA_DIARIA_NAO_VALIDADA' });
      }
      req.confere = { ...(req.confere || {}), contaCodigo };
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { criarRouterSenhaDiaria, criarMiddlewareSenhaDiaria };
