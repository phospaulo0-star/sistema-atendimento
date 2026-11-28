'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { gerarSenhaAleatoria, podeOperarConta } = require('./senhas-diarias');

test('senha diária é aleatória, forte e usa caracteres legíveis', () => {
  const a = gerarSenhaAleatoria();
  const b = gerarSenhaAleatoria();
  assert.equal(a.length, 16);
  assert.notEqual(a, b);
  assert.match(a, /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%]+$/);
});

test('administrador, chefe e auxiliar podem operar nas cinco contas', () => {
  for (const perfil of ['ADMINISTRADOR', 'CHEFE', 'AUXILIAR']) {
    for (const conta of ['A', 'B', 'C', 'D', 'VIRTUAL']) {
      assert.equal(podeOperarConta({ ativo: true, perfil }, conta), true);
    }
  }
});

test('responsável só opera nas contas das áreas vinculadas', () => {
  const usuario = { ativo: true, perfil: 'RESPONSAVEL_AREA', contas: ['C'] };
  assert.equal(podeOperarConta(usuario, 'C'), true);
  assert.equal(podeOperarConta(usuario, 'A'), false);
  assert.equal(podeOperarConta(usuario, 'VIRTUAL'), false);
});

test('usuário inativo e conta inválida são sempre recusados', () => {
  assert.equal(podeOperarConta({ ativo: false, perfil: 'CHEFE' }, 'A'), false);
  assert.equal(podeOperarConta({ ativo: true, perfil: 'CHEFE' }, 'X'), false);
});
