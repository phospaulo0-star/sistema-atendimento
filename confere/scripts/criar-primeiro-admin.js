'use strict';

// Provisionamento único do primeiro administrador.
// Nunca expõe a senha em argumentos de linha de comando ou logs.

const { getConferePool, fecharPoolConfere } = require('../database/pool');
const { gerarHashSenha } = require('../seguranca/senhas-pessoais');

async function criarPrimeiroAdmin({ pool, login, nome, senha }) {
  const loginNormalizado = String(login || '').trim().toLowerCase();
  const nomeNormalizado = String(nome || '').trim();
  const senhaInformada = String(senha || '');

  if (!/^[a-z0-9._-]{3,60}$/.test(loginNormalizado) || nomeNormalizado.length < 2 || nomeNormalizado.length > 120
      || senhaInformada.length < 12 || senhaInformada.length > 256) {
    throw new Error('Configure login, nome e senha de bootstrap conforme a política.');
  }

  const client = await pool.connect();
  let transacaoIniciada = false;
  try {
    await client.query('BEGIN');
    transacaoIniciada = true;
    await client.query('LOCK TABLE confere.usuarios IN EXCLUSIVE MODE');
    const count = await client.query('SELECT count(*)::int AS total FROM confere.usuarios');
    if (count.rows[0].total !== 0) {
      await client.query('ROLLBACK');
      transacaoIniciada = false;
      return { criado: false, motivo: 'JA_EXISTE_USUARIO' };
    }
    const hash = await gerarHashSenha(senhaInformada);
    await client.query(
      `INSERT INTO confere.usuarios (login, nome_exibicao, senha_hash, perfil, ativo)
       VALUES ($1, $2, $3, 'ADMINISTRADOR', TRUE)`,
      [loginNormalizado, nomeNormalizado, hash]
    );
    await client.query('COMMIT');
    transacaoIniciada = false;
    return { criado: true };
  } catch (error) {
    if (transacaoIniciada) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const pool = getConferePool();
  try {
    const resultado = await criarPrimeiroAdmin({
      pool,
      login: process.env.CONFERE_BOOTSTRAP_LOGIN,
      nome: process.env.CONFERE_BOOTSTRAP_NOME,
      senha: process.env.CONFERE_BOOTSTRAP_SENHA
    });
    if (resultado.criado) {
      process.stdout.write('Primeiro administrador criado. Remova imediatamente as variáveis de bootstrap do ambiente.\\n');
    } else {
      process.stdout.write('Bootstrap ignorado: já existe usuário cadastrado.\\n');
    }
  } finally {
    await fecharPoolConfere();
  }
}

if (require.main === module) {
  main().catch((error) => {
    process.stderr.write(`Falha no bootstrap: ${error.message}\\n`);
    process.exitCode = 1;
  });
}

module.exports = { main, criarPrimeiroAdmin };
