'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  agruparItensEmLinhas,
  identificarEstruturaDaPagina,
  extrairPdf
} = require('./leitor-pdf');

test('agrupa itens do PDF por linha e ordena da esquerda para a direita', () => {
  const linhas = agruparItensEmLinhas([
    { str: '18/12/2025', transform: [1, 0, 0, 1, 150, 700] },
    { str: 'NOME DO INTERNO', transform: [1, 0, 0, 1, 20, 700] },
    { str: 'CELA 002', transform: [1, 0, 0, 1, 20, 680] }
  ]);
  assert.equal(linhas.length, 2);
  assert.equal(linhas[0].texto, 'NOME DO INTERNO 18/12/2025');
  assert.equal(linhas[1].texto, 'CELA 002');
});

test('identifica cabeçalhos de cela e totais impressos', () => {
  const resultado = identificarEstruturaDaPagina([
    { texto: 'CELA 001UNICO SOLARIO' },
    { texto: 'TOTAL CELA....: 12' },
    { texto: 'CELA 002' },
    { texto: 'TOTAL CELA....: 10' }
  ]);
  assert.deepEqual(resultado.celas, [1, 2]);
  assert.deepEqual(resultado.totais, [
    { celaAnterior: 1, quantidade: 12 },
    { celaAnterior: 2, quantidade: 10 }
  ]);
});

test('rejeita arquivo que não seja PDF', async () => {
  await assert.rejects(
    extrairPdf(Buffer.from('não é pdf')),
    (erro) => erro.codigo === 'ARQUIVO_NAO_PDF'
  );
});

test('não exige nem cria campo RGI na extração', () => {
  const linhas = agruparItensEmLinhas([
    { str: 'NOME DO INTERNO', transform: [1, 0, 0, 1, 10, 20] },
    { str: '18/12/2025', transform: [1, 0, 0, 1, 150, 20] }
  ]);
  assert.equal(Object.hasOwn(linhas[0], 'rgi'), false);
});
