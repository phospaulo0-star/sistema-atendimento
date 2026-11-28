'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { gerarHashSenha, verificarSenha } = require('./senhas-pessoais');

test('gera hash scrypt salgado e valida senha correta', async () => {
  const hash = await gerarHashSenha('Senha pessoal forte 2026!');
  assert.match(hash, /^scrypt\$16384\$8\$1\$/);
  assert.notEqual(hash, 'Senha pessoal forte 2026!');
  assert.equal(await verificarSenha('Senha pessoal forte 2026!', hash), true);
});

test('hashes diferentes para a mesma senha por causa do salt individual', async () => {
  const a = await gerarHashSenha('Senha pessoal forte 2026!');
  const b = await gerarHashSenha('Senha pessoal forte 2026!');
  assert.notEqual(a, b);
  assert.equal(await verificarSenha('Senha pessoal forte 2026!', a), true);
  assert.equal(await verificarSenha('Senha pessoal forte 2026!', b), true);
});

test('rejeita senha incorreta, hash adulterado e entradas inválidas', async () => {
  const hash = await gerarHashSenha('Senha pessoal forte 2026!');
  assert.equal(await verificarSenha('outra senha', hash), false);
  assert.equal(await verificarSenha('Senha pessoal forte 2026!', 'texto-qualquer'), false);
  assert.equal(await verificarSenha(null, hash), false);
  await assert.rejects(() => gerarHashSenha('curta'), TypeError);
});
