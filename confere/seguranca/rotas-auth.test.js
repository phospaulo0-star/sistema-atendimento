'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { hashChaveRateLimit, origemPermitida, COOKIE_MAX_AGE_MS, LIMITE_TENTATIVAS } = require('./rotas-auth');

test('chave de rate limit não revela login ou endereço IP', () => {
  const segredo = 's'.repeat(40);
  const chave = hashChaveRateLimit('ChefeA', '192.0.2.1', segredo);
  assert.match(chave, /^[a-f0-9]{64}$/);
  assert.notEqual(chave, 'ChefeA');
  assert.notEqual(chave, '192.0.2.1');
  assert.notEqual(chave, hashChaveRateLimit('chefea', '192.0.2.2', segredo));
});

test('origem deve corresponder exatamente à origem autorizada', () => {
  const req = { get: (nome) => nome === 'origin' ? 'https://confere.exemplo.gov.br' : undefined };
  assert.equal(origemPermitida(req, 'https://confere.exemplo.gov.br'), true);
  assert.equal(origemPermitida(req, 'https://outro.exemplo.gov.br'), false);
  assert.equal(origemPermitida({ get: () => undefined }, 'https://confere.exemplo.gov.br'), false);
});

test('limite de tentativas e duração de cookie persistente são definidos', () => {
  assert.equal(LIMITE_TENTATIVAS, 5);
  assert.ok(COOKIE_MAX_AGE_MS >= 399 * 24 * 60 * 60 * 1000);
});
