'use strict';

const { createHash, createHmac } = require('node:crypto');
const { verificarSenha } = require('./senhas-pessoais');
const { COOKIE_NAME, cookieOptions, lerCookie, criarMiddlewareSessao } = require('./sessoes');

const COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;
const LIMITE_TENTATIVAS = 5;
const JANELA_MS = 15 * 60 * 1000;
const BLOQUEIO_MS = 15 * 60 * 1000;

function hashChaveRateLimit(login, ip, segredo) {
  return createHmac('sha256', segredo)
    .update(String(login).trim().toLowerCase())
    .update('|')
    .update(String(ip || 'ip-desconhecido'))
    .digest('hex');
}

function origemPermitida(req, origemConfigurada) {
  if (!origemConfigurada) return false;
  const origemRecebida = req.get('origin');
  if (!origemRecebida) return false;
  try {
    return new URL(origemRecebida).origin === new URL(origemConfigurada).origin;
  } catch {
    return false;
  }
}

function criarRouterAuth({ express, pool, sessoes, appOrigin, segredoRateLimit }) {
  if (!express?.Router || !pool?.query || !sessoes) {
    throw new TypeError('Express, pool PostgreSQL e serviço de sessões são obrigatórios.');
  }
  if (typeof segredoRateLimit !== 'string' || segredoRateLimit.length < 32) {
    throw new Error('CONFERE_RATE_LIMIT_SECRET deve possuir pelo menos 32 caracteres.');
  }
  if (!appOrigin) throw new Error('CONFERE_APP_ORIGIN deve ser configurada.');

  const router = express.Router();
  const middlewareSessao = criarMiddlewareSessao(sessoes);

  function exigirOrigem(req, res, next) {
    if (!origemPermitida(req, appOrigin)) {
      return res.status(403).json({ ok: false, erro: 'ORIGEM_NAO_PERMITIDA' });
    }
    return next();
  }

  async function lerBloqueio(chave) {
    const r = await pool.query(
      'SELECT tentativas, janela_inicio, bloqueado_ate FROM confere.tentativas_login WHERE chave_hash = $1',
      [chave]
    );
    if (!r.rows.length) return { bloqueado: false };
    const row = r.rows[0];
    const agora = Date.now();
    if (row.bloqueado_ate && new Date(row.bloqueado_ate).getTime() > agora) {
      return { bloqueado: true };
    }
    if (agora - new Date(row.janela_inicio).getTime() > JANELA_MS) {
      await pool.query('DELETE FROM confere.tentativas_login WHERE chave_hash = $1', [chave]);
      return { bloqueado: false };
    }
    return { bloqueado: false };
  }

  async function registrarFalha(chave) {
    await pool.query(
      `INSERT INTO confere.tentativas_login
         (chave_hash, tentativas, janela_inicio, bloqueado_ate, atualizado_em)
       VALUES ($1, 1, now(), NULL, now())
       ON CONFLICT (chave_hash) DO UPDATE SET
         tentativas = CASE
           WHEN confere.tentativas_login.janela_inicio < now() - INTERVAL '15 minutes' THEN 1
           ELSE confere.tentativas_login.tentativas + 1
         END,
         janela_inicio = CASE
           WHEN confere.tentativas_login.janela_inicio < now() - INTERVAL '15 minutes' THEN now()
           ELSE confere.tentativas_login.janela_inicio
         END,
         bloqueado_ate = CASE
           WHEN confere.tentativas_login.janela_inicio < now() - INTERVAL '15 minutes' THEN NULL
           WHEN confere.tentativas_login.tentativas + 1 >= $2 THEN now() + INTERVAL '15 minutes'
           ELSE confere.tentativas_login.bloqueado_ate
         END,
         atualizado_em = now()`,
      [chave, LIMITE_TENTATIVAS]
    );
  }

  router.post('/login', exigirOrigem, async (req, res, next) => {
    try {
      const login = typeof req.body?.login === 'string' ? req.body.login.trim().toLowerCase() : '';
      const senha = typeof req.body?.senha === 'string' ? req.body.senha : '';
      if (!login || login.length > 120 || !senha || senha.length > 256) {
        return res.status(401).json({ ok: false, erro: 'CREDENCIAIS_INVALIDAS' });
      }

      const chave = hashChaveRateLimit(login, req.ip, segredoRateLimit);
      if ((await lerBloqueio(chave)).bloqueado) {
        return res.status(429).json({ ok: false, erro: 'TENTE_NOVAMENTE_MAIS_TARDE' });
      }

      const consulta = await pool.query(
        `SELECT id, senha_hash, ativo
         FROM confere.usuarios
         WHERE lower(login) = $1
         LIMIT 1`,
        [login]
      );
      const usuario = consulta.rows[0];
      // Executa scrypt também para login inexistente, reduzindo diferença temporal.
      const hashFicticio = 'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$' + 'A'.repeat(86);
      const senhaValida = await verificarSenha(
        senha,
        usuario?.senha_hash || hashFicticio
      );

      if (!usuario || usuario.ativo !== true || !senhaValida) {
        await registrarFalha(chave);
        return res.status(401).json({ ok: false, erro: 'CREDENCIAIS_INVALIDAS' });
      }

      await pool.query('DELETE FROM confere.tentativas_login WHERE chave_hash = $1', [chave]);
      const token = await sessoes.criar({ usuarioId: usuario.id, userAgent: req.get('user-agent') || null });
      res.cookie(COOKIE_NAME, token, {
        ...cookieOptions(true),
        maxAge: COOKIE_MAX_AGE_MS
      });
      return res.json({
        ok: true,
        usuario: { login },
        senhaDiariaNecessaria: true
      });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/me', middlewareSessao, (req, res) => {
    if (!req.auth?.user) return res.status(401).json({ ok: false, erro: 'SESSAO_NAO_AUTENTICADA' });
    // A senha diária permanece obrigatória para mutações até a implementação do verificador.
    const token = lerCookie(req.headers.cookie);
    if (token) {
      res.cookie(COOKIE_NAME, token, {
        ...cookieOptions(true),
        maxAge: COOKIE_MAX_AGE_MS
      });
    }
    return res.json({
      ok: true,
      usuario: req.auth.user,
      senhaDiariaNecessaria: true,
      mutacoesLiberadas: false
    });
  });

  router.post('/logout', exigirOrigem, middlewareSessao, async (req, res, next) => {
    try {
      const token = lerCookie(req.headers.cookie);
      if (token) await sessoes.revogar(token, 'LOGOUT_USUARIO');
      res.clearCookie(COOKIE_NAME, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
      return res.json({ ok: true });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = {
  criarRouterAuth,
  hashChaveRateLimit,
  origemPermitida,
  COOKIE_MAX_AGE_MS,
  LIMITE_TENTATIVAS
};
