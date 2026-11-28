'use strict';

const { randomBytes, scrypt: scryptCallback, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');

const scrypt = promisify(scryptCallback);
const PARAMETROS = Object.freeze({ N: 16384, r: 8, p: 1, keyLength: 64, maxmem: 64 * 1024 * 1024 });
const FORMATO = 'scrypt';

async function gerarHashSenha(senha) {
  if (typeof senha !== 'string' || senha.length < 12 || senha.length > 256) {
    throw new TypeError('A senha pessoal deve possuir entre 12 e 256 caracteres.');
  }
  const salt = randomBytes(16);
  const derivada = await scrypt(senha, salt, PARAMETROS.keyLength, {
    N: PARAMETROS.N, r: PARAMETROS.r, p: PARAMETROS.p, maxmem: PARAMETROS.maxmem
  });
  return [
    FORMATO,
    PARAMETROS.N,
    PARAMETROS.r,
    PARAMETROS.p,
    salt.toString('base64url'),
    Buffer.from(derivada).toString('base64url')
  ].join('$');
}

async function verificarSenha(senha, hashArmazenado) {
  if (typeof senha !== 'string' || typeof hashArmazenado !== 'string') return false;
  const partes = hashArmazenado.split('$');
  if (partes.length !== 6 || partes[0] !== FORMATO) return false;

  const N = Number(partes[1]);
  const r = Number(partes[2]);
  const p = Number(partes[3]);
  // Aceita somente os parâmetros versionados por este módulo.
  if (N !== PARAMETROS.N || r !== PARAMETROS.r || p !== PARAMETROS.p) return false;

  let salt, esperado;
  try {
    salt = Buffer.from(partes[4], 'base64url');
    esperado = Buffer.from(partes[5], 'base64url');
  } catch {
    return false;
  }
  if (salt.length !== 16 || esperado.length !== PARAMETROS.keyLength) return false;

  const calculado = Buffer.from(await scrypt(senha, salt, PARAMETROS.keyLength, {
    N, r, p, maxmem: PARAMETROS.maxmem
  }));
  return timingSafeEqual(calculado, esperado);
}

module.exports = { gerarHashSenha, verificarSenha, PARAMETROS };
