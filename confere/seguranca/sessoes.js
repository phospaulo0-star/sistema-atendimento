'use strict';

const { randomBytes, createHash } = require('node:crypto');

const COOKIE_NAME = 'confere_sid';
// Prazo máximo do cookie no navegador; não representa expiração por inatividade no banco.\nconst COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;

function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function gerarToken() {
  return randomBytes(32).toString('base64url');
}

function lerCookie(header, nome = COOKIE_NAME) {
  if (typeof header !== 'string') return null;
  for (const parte of header.split(';')) {
    const indice = parte.indexOf('=');
    if (indice < 0) continue;
    const chave = parte.slice(0, indice).trim();
    if (chave !== nome) continue;
    const valor = parte.slice(indice + 1).trim();
    try {
      return decodeURIComponent(valor);
    } catch {
      return null;
    }
  }
  return null;
}

function cookieOptions(secure = true) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: COOKIE_MAX_AGE_MS
  };
}

function criarServicoSessoes({ pool, agora = () => new Date() }) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('Pool PostgreSQL válido é obrigatório.');
  }

  async function criar({ usuarioId, ipHash = null, userAgent = null }) {
    if (!usuarioId) throw new TypeError('usuarioId é obrigatório.');
    const token = gerarToken();
    const insercao = await pool.query(
      `INSERT INTO confere.sessoes
        (usuario_id, token_hash, ip_hash, user_agent, expira_em)
       SELECT u.id, $2, $3, $4, NULL
       FROM confere.usuarios u
       WHERE u.id = $1 AND u.ativo = TRUE`,
      [usuarioId, hashToken(token), ipHash, userAgent ? String(userAgent).slice(0, 300) : null]
    );
    if (insercao.rowCount !== 1) throw new Error('Usuário inexistente ou inativo.');
    return token;
  }

  async function buscar(token) {
    if (typeof token !== 'string' || token.length < 32 || token.length > 200) return null;
    const result = await pool.query(
      `SELECT s.id AS sessao_id, u.id, u.login, u.nome_exibicao,
              u.perfil, u.ativo,
              COALESCE(
                jsonb_agg(DISTINCT a.id::text) FILTER (WHERE a.id IS NOT NULL),
                '[]'::jsonb
              ) AS areas,
              COALESCE(
                jsonb_agg(DISTINCT a.conta_codigo) FILTER (WHERE a.conta_codigo IS NOT NULL),
                '[]'::jsonb
              ) AS contas
       FROM confere.sessoes s
       JOIN confere.usuarios u ON u.id = s.usuario_id
       LEFT JOIN confere.usuario_areas ua ON ua.usuario_id = u.id
       LEFT JOIN confere.areas a ON a.id = ua.area_id AND a.ativa = TRUE
       WHERE s.token_hash = $1
         AND s.revogada_em IS NULL
         AND (s.expira_em IS NULL OR s.expira_em > $2)
         AND u.ativo = TRUE
       GROUP BY s.id, u.id
       LIMIT 1`,
      [hashToken(token), agora()]
    );
    if (!result.rows.length) return null;

    const row = result.rows[0];
    // Atualiza a telemetria no máximo a cada cinco minutos; isso NÃO expira a sessão.
    await pool.query(
      `UPDATE confere.sessoes
       SET ultimo_uso_em = $2
       WHERE id = $1
         AND ultimo_uso_em < $2 - INTERVAL '5 minutes'
         AND revogada_em IS NULL`,
      [row.sessao_id, agora()]
    );

    return {
      sessaoId: row.sessao_id,
      user: {
        id: row.id,
        login: row.login,
        nome_exibicao: row.nome_exibicao,
        perfil: row.perfil,
        ativo: row.ativo,
        areas: row.areas,
        contas: row.contas
      }
    };
  }

  async function revogar(token, motivo = 'LOGOUT_USUARIO') {
    if (typeof token !== 'string' || token.length < 32 || token.length > 200) return false;
    const result = await pool.query(
      `UPDATE confere.sessoes
       SET revogada_em = $2, motivo_revogacao = $3
       WHERE token_hash = $1 AND revogada_em IS NULL
       RETURNING id`,
      [hashToken(token), agora(), String(motivo).slice(0, 80)]
    );
    return result.rowCount > 0;
  }

  return { criar, buscar, revogar };
}

function criarMiddlewareSessao(servico) {
  return async function middlewareSessao(req, res, next) {
    try {
      const token = lerCookie(req.headers.cookie);
      if (!token) {
        req.auth = null;
        return next();
      }
      const sessao = await servico.buscar(token);
      req.auth = sessao ? { user: sessao.user, sessionId: sessao.sessaoId } : null;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = {
  COOKIE_NAME,
  COOKIE_MAX_AGE_MS,
  hashToken,
  lerCookie,
  cookieOptions,
  criarServicoSessoes,
  criarMiddlewareSessao
};
