'use strict';

const { gerarHashSenha } = require('./senhas-pessoais');
const { criarMiddlewareSessao } = require('./sessoes');

const PERFIS = new Set(['ADMINISTRADOR', 'CHEFE', 'AUXILIAR', 'RESPONSAVEL_AREA']);

function criarRouterAdministracao({ express, pool, sessoes, appOrigin }) {
  const router = express.Router();
  const sessaoMiddleware = criarMiddlewareSessao(sessoes);

  function origem(req, res, next) {
    try {
      if (new URL(req.get('origin') || '').origin !== new URL(appOrigin || '').origin) {
        return res.status(403).json({ ok: false, erro: 'ORIGEM_NAO_PERMITIDA' });
      }
      return next();
    } catch {
      return res.status(403).json({ ok: false, erro: 'ORIGEM_NAO_PERMITIDA' });
    }
  }

  function somenteAdministrador(req, res, next) {
    if (!req.auth?.user || !req.auth?.sessionId) {
      return res.status(401).json({ ok: false, erro: 'SESSAO_NAO_AUTENTICADA' });
    }
    if (req.auth.user.perfil !== 'ADMINISTRADOR') {
      return res.status(403).json({ ok: false, erro: 'SOMENTE_ADMINISTRADOR' });
    }
    return next();
  }

  router.get('/users', sessaoMiddleware, somenteAdministrador, async (_req, res, next) => {
    try {
      const r = await pool.query(
        `SELECT u.id, u.login, u.nome_exibicao, u.perfil, u.ativo, u.created_at,
                COALESCE(jsonb_agg(a.codigo) FILTER (WHERE a.codigo IS NOT NULL), '[]'::jsonb) AS areas
         FROM confere.usuarios u
         LEFT JOIN confere.usuario_areas ua ON ua.usuario_id = u.id
         LEFT JOIN confere.areas a ON a.id = ua.area_id
         GROUP BY u.id
         ORDER BY u.nome_exibicao`
      );
      return res.json({ ok: true, usuarios: r.rows });
    } catch (error) { return next(error); }
  });

  router.post('/users', origem, sessaoMiddleware, somenteAdministrador, async (req, res, next) => {
    let client;
    let transacaoIniciada = false;
    try {
      client = await pool.connect();
      const login = typeof req.body?.login === 'string' ? req.body.login.trim().toLowerCase() : '';
      const nome = typeof req.body?.nomeExibicao === 'string' ? req.body.nomeExibicao.trim() : '';
      const senha = typeof req.body?.senhaInicial === 'string' ? req.body.senhaInicial : '';
      const perfil = req.body?.perfil;
      const codigos = Array.isArray(req.body?.areas) ? [...new Set(req.body.areas)] : [];

      if (!/^[a-z0-9._-]{3,60}$/.test(login) || nome.length < 2 || nome.length > 120
          || senha.length < 12 || senha.length > 256 || !PERFIS.has(perfil)) {
        return res.status(400).json({ ok: false, erro: 'DADOS_DO_USUARIO_INVALIDOS' });
      }
      if (perfil === 'RESPONSAVEL_AREA' && codigos.length === 0) {
        return res.status(400).json({ ok: false, erro: 'RESPONSAVEL_DEVE_TER_AREA' });
      }
      if (codigos.length > 8 || codigos.some((x) => typeof x !== 'string')) {
        return res.status(400).json({ ok: false, erro: 'AREAS_INVALIDAS' });
      }

      const senhaHash = await gerarHashSenha(senha);
      await client.query('BEGIN');
      transacaoIniciada = true;
      const areas = codigos.length
        ? await client.query('SELECT id, codigo FROM confere.areas WHERE codigo = ANY($1::text[]) AND ativa = TRUE FOR SHARE', [codigos])
        : { rows: [] };
      if (areas.rows.length !== codigos.length) {
        await client.query('ROLLBACK');
        transacaoIniciada = false;
        return res.status(400).json({ ok: false, erro: 'AREA_INEXISTENTE_OU_INATIVA' });
      }
      const inserted = await client.query(
        `INSERT INTO confere.usuarios (login, nome_exibicao, senha_hash, perfil)
         VALUES ($1, $2, $3, $4)
         RETURNING id, login, nome_exibicao, perfil, ativo`,
        [login, nome, senhaHash, perfil]
      );
      for (const area of areas.rows) {
        await client.query(
          'INSERT INTO confere.usuario_areas (usuario_id, area_id) VALUES ($1, $2)',
          [inserted.rows[0].id, area.id]
        );
      }
      await client.query('COMMIT');
      transacaoIniciada = false;
      return res.status(201).json({ ok: true, usuario: inserted.rows[0] });
    } catch (error) {
      if (client && transacaoIniciada) await client.query('ROLLBACK').catch(() => {});
      if (error.code === '23505') return res.status(409).json({ ok: false, erro: 'LOGIN_JA_EXISTE' });
      return next(error);
    } finally {
      if (client) client.release();
    }
  });

  router.post('/users/:id/reset-password', origem, sessaoMiddleware, somenteAdministrador, async (req, res, next) => {
    let client;
    let transacaoIniciada = false;
    try {
      const senha = typeof req.body?.novaSenha === 'string' ? req.body.novaSenha : '';
      if (senha.length < 12 || senha.length > 256) {
        return res.status(400).json({ ok: false, erro: 'SENHA_FORA_DA_POLITICA' });
      }
      const hash = await gerarHashSenha(senha);
      client = await pool.connect();
      await client.query('BEGIN');
      transacaoIniciada = true;
      const r = await client.query(
        'UPDATE confere.usuarios SET senha_hash = $2, updated_at = now() WHERE id = $1 AND ativo = TRUE RETURNING id',
        [req.params.id, hash]
      );
      if (!r.rowCount) {
        await client.query('ROLLBACK');
        transacaoIniciada = false;
        return res.status(404).json({ ok: false, erro: 'USUARIO_NAO_ENCONTRADO' });
      }
      await client.query(
        `UPDATE confere.sessoes SET revogada_em = now(), motivo_revogacao = 'TROCA_SENHA_ADMIN'
         WHERE usuario_id = $1 AND revogada_em IS NULL`,
        [req.params.id]
      );
      await client.query('COMMIT');
      transacaoIniciada = false;
      return res.json({ ok: true, sessoesEncerradas: true });
    } catch (error) {
      if (client && transacaoIniciada) await client.query('ROLLBACK').catch(() => {});
      return next(error);
    } finally {
      if (client) client.release();
    }
  });

  router.post('/users/:id/deactivate', origem, sessaoMiddleware, somenteAdministrador, async (req, res, next) => {
    let client;
    let transacaoIniciada = false;
    try {
      if (req.params.id === req.auth.user.id) {
        return res.status(400).json({ ok: false, erro: 'NAO_PODE_DESATIVAR_PROPRIA_CONTA' });
      }
      client = await pool.connect();
      await client.query('BEGIN');
      transacaoIniciada = true;
      const r = await client.query(
        'UPDATE confere.usuarios SET ativo = FALSE, updated_at = now() WHERE id = $1 AND ativo = TRUE RETURNING id',
        [req.params.id]
      );
      if (!r.rowCount) {
        await client.query('ROLLBACK');
        transacaoIniciada = false;
        return res.status(404).json({ ok: false, erro: 'USUARIO_NAO_ENCONTRADO' });
      }
      await client.query(
        `UPDATE confere.sessoes SET revogada_em = now(), motivo_revogacao = 'USUARIO_DESATIVADO'
         WHERE usuario_id = $1 AND revogada_em IS NULL`,
        [req.params.id]
      );
      await client.query('COMMIT');
      transacaoIniciada = false;
      return res.json({ ok: true, sessoesEncerradas: true });
    } catch (error) {
      if (client && transacaoIniciada) await client.query('ROLLBACK').catch(() => {});
      return next(error);
    } finally {
      if (client) client.release();
    }
  });

  return router;
}

module.exports = { criarRouterAdministracao };
