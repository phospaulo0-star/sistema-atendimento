'use strict';

const { randomBytes } = require('node:crypto');
const { gerarHashSenha, verificarSenha } = require('./senhas-pessoais');

const CONTAS = Object.freeze(['A', 'B', 'C', 'D', 'VIRTUAL']);
const ALFABETO = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%';
const PERFIS_GERADORES = new Set(['ADMINISTRADOR', 'CHEFE', 'AUXILIAR']);

function gerarSenhaAleatoria(tamanho = 16) {
  const bytes = randomBytes(tamanho);
  let senha = '';
  for (const byte of bytes) senha += ALFABETO[byte % ALFABETO.length];
  return senha;
}

function podeOperarConta(usuario, contaCodigo) {
  if (!usuario || usuario.ativo !== true || !CONTAS.includes(contaCodigo)) return false;
  if (PERFIS_GERADORES.has(usuario.perfil)) return true;
  return usuario.perfil === 'RESPONSAVEL_AREA' && Array.isArray(usuario.contas)
    && usuario.contas.includes(contaCodigo);
}

function criarServicoSenhasDiarias({ pool, agora = () => new Date() }) {
  if (!pool?.connect) throw new TypeError('Pool PostgreSQL com connect() é obrigatório.');

  async function gerar({ contaCodigo, usuarioId, perfil }) {
    if (!PERFIS_GERADORES.has(perfil)) {
      const error = new Error('Perfil não autorizado a gerar senha diária.');
      error.statusHttp = 403;
      throw error;
    }
    if (!CONTAS.includes(contaCodigo)) throw new TypeError('Conta operacional inválida.');

    const senha = gerarSenhaAleatoria();
    const senhaHash = await gerarHashSenha(senha);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`confere-senha-diaria-${contaCodigo}`]);
      const janela = await client.query(
        `WITH relogio_local AS (
           SELECT (now() AT TIME ZONE 'America/Campo_Grande') AS agora_local
         ), inicio AS (
           SELECT CASE
             WHEN agora_local::time >= TIME '08:00'
               THEN date_trunc('day', agora_local) + INTERVAL '8 hours'
             ELSE date_trunc('day', agora_local) - INTERVAL '16 hours'
           END AS inicio_local
           FROM relogio_local
         )
         SELECT inicio_local AT TIME ZONE 'America/Campo_Grande' AS valid_from,
                (inicio_local + INTERVAL '1 day') AT TIME ZONE 'America/Campo_Grande' AS valid_until
         FROM inicio`
      );
      const { valid_from, valid_until } = janela.rows[0];
      await client.query(
        `UPDATE confere.senhas_diarias
         SET ativa = FALSE
         WHERE conta_codigo = $1 AND ativa = TRUE
           AND valid_from < $3 AND valid_until > $2`,
        [contaCodigo, valid_from, valid_until]
      );
      const inserida = await client.query(
        `INSERT INTO confere.senhas_diarias
           (conta_codigo, senha_hash, valid_from, valid_until, gerada_por, ativa)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         RETURNING id, valid_from, valid_until`,
        [contaCodigo, senhaHash, valid_from, valid_until, usuarioId]
      );
      await client.query('COMMIT');
      return {
        senha,
        id: inserida.rows[0].id,
        validFrom: inserida.rows[0].valid_from,
        validUntil: inserida.rows[0].valid_until
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async function validar({ contaCodigo, senha, sessaoId }) {
    if (!CONTAS.includes(contaCodigo) || typeof senha !== 'string' || !senha || senha.length > 128) {
      return false;
    }
    const consulta = await pool.query(
      `SELECT id, senha_hash, valid_until
       FROM confere.senhas_diarias
       WHERE conta_codigo = $1 AND ativa = TRUE
         AND valid_from <= $2 AND valid_until > $2
       ORDER BY valid_from DESC
       LIMIT 1`,
      [contaCodigo, agora()]
    );
    const registro = consulta.rows[0];
    if (!registro || !(await verificarSenha(senha, registro.senha_hash))) return false;

    await pool.query(
      `INSERT INTO confere.validacoes_senhas_diarias
         (sessao_id, conta_codigo, senha_diaria_id, valida_ate)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (sessao_id, conta_codigo, senha_diaria_id)
       DO UPDATE SET validada_em = now(), valida_ate = EXCLUDED.valida_ate`,
      [sessaoId, contaCodigo, registro.id, registro.valid_until]
    );
    return true;
  }

  async function exigirValidacao({ sessaoId, contaCodigo }) {
    const r = await pool.query(
      `SELECT 1
       FROM confere.validacoes_senhas_diarias v
       JOIN confere.senhas_diarias d ON d.id = v.senha_diaria_id
       JOIN confere.sessoes s ON s.id = v.sessao_id
       WHERE v.sessao_id = $1 AND v.conta_codigo = $2
         AND v.valida_ate > $3
         AND d.ativa = TRUE AND d.valid_from <= $3 AND d.valid_until > $3
         AND s.revogada_em IS NULL
       LIMIT 1`,
      [sessaoId, contaCodigo, agora()]
    );
    return r.rowCount === 1;
  }

  return { gerar, validar, exigirValidacao };
}

module.exports = {
  CONTAS,
  PERFIS_GERADORES,
  gerarSenhaAleatoria,
  podeOperarConta,
  criarServicoSenhasDiarias
};
