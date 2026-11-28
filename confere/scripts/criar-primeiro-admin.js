'use strict';

// Provisionamento manual e único do primeiro administrador.
// Nunca expõe a senha em argumentos de linha de comando ou logs.

const { getConferePool, fecharPoolConfere } = require('../database/pool');
const { gerarHashSenha } = require('../seguranca/senhas-pessoais');

async function main() {
  const login = String(process.env.CONFERE_BOOTSTRAP_LOGIN || '').trim().toLowerCase();
  const nome = String(process.env.CONFERE_BOOTSTRAP_NOME || '').trim();
  const senha = String(process.env.CONFERE_BOOTSTRAP_SENHA || '');

  if (!/^[a-z0-9._-]{3,60}$/.test(login) || nome.length < 2 || nome.length > 120
      || senha.length < 12 || senha.length > 256) {
    throw new Error('Configure CONFERE_BOOTSTRAP_LOGIN, CONFERE_BOOTSTRAP_NOME e CONFERE_BOOTSTRAP_SENHA conforme a política.');
  }

  const pool = getConferePool();
  const client = await pool.connect();
  let transacaoIniciada = false;
  try {
    await client.query('BEGIN');
    transacaoIniciada = true;
    await client.query('LOCK TABLE confere.usuarios IN EXCLUSIVE MODE');
    const count = await client.query('SELECT count(*)::int AS total FROM confere.usuarios');
    if (count.rows[0].total !== 0) {
      throw new Error('Bootstrap bloqueado: já existe usuário cadastrado. Use a administração autenticada.');
    }
    const hash = await gerarHashSenha(senha);
    await client.query(
      `INSERT INTO confere.usuarios (login, nome_exibicao, senha_hash, perfil, ativo)
       VALUES ($1, $2, $3, 'ADMINISTRADOR', TRUE)`,
      [login, nome, hash]
    );
    await client.query('COMMIT');
    transacaoIniciada = false;
    process.stdout.write('Primeiro administrador criado. Remova imediatamente as variáveis de bootstrap do ambiente.\n');
  } catch (error) {
    if (transacaoIniciada) await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await fecharPoolConfere();
  }
}

if (require.main === module) {
  main().catch((error) => {
    // Não imprimir variáveis de ambiente nem conteúdo de credenciais.
    process.stderr.write(`Falha no bootstrap: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { main };
