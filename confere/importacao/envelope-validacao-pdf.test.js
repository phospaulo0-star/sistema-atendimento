'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarEnvelopeValidacaoPdf } = require('./envelope-validacao-pdf');

function resultado(overrides = {}) {
  return {
    nomeMotor: 'pdfjs-dist',
    versaoMotor: '4.10.38',
    hashArquivoSha256: 'A'.repeat(64),
    quantidadePaginas: 2,
    quantidadeRegistrosExtraidos: 12,
    celasIdentificadas: [1, 2, 3],
    validacaoTotais: {
      aprovado: false,
      totalPavilhaoDeclarado: 12,
      totalExtraido: 11,
      somaTotaisCelas: 11
    },
    pendenciasDeRevisao: [
      { pagina: 2, motivo: 'PAGINA_SEM_TEXTO_UTIL' },
      { indices: [1, 4], paginas: [1, 2], motivo: 'POSSIVEL_DUPLICIDADE_NOME_E_CELA', nome: 'DADO PESSOAL QUE NÃO PODE SER SALVO' },
      { hashTexto: 'b'.repeat(64), motivo: 'POSSIVEL_PAGINA_DUPLICADA' }
    ],
    paginas: [{ textoExtraido: 'CONTEÚDO PESSOAL' }],
    registrosExtraidos: [{ nome: 'NOME PESSOAL', cela: 1 }],
    ...overrides
  };
}

test('cria envelope mínimo e mantém pendências sanitizadas', () => {
  const envelope = criarEnvelopeValidacaoPdf(resultado(), 1);
  assert.equal(envelope.tentativa, 1);
  assert.equal(envelope.hash_arquivo_sha256, 'a'.repeat(64));
  assert.equal(envelope.validacao_tecnica_concluida, true);
  assert.equal(envelope.validacao_totais_aprovada, false);
  assert.equal(envelope.quantidade_pendencias, 3);
  assert.deepEqual(envelope.pendencias_de_revisao[1], {
    indices: [1, 4],
    paginas: [1, 2],
    motivo: 'POSSIVEL_DUPLICIDADE_NOME_E_CELA'
  });
  const serialized = JSON.stringify(envelope);
  assert.equal(serialized.includes('NOME PESSOAL'), false);
  assert.equal(serialized.includes('CONTEÚDO PESSOAL'), false);
  assert.equal(serialized.includes('DADO PESSOAL'), false);
  assert.equal(serialized.includes('hashTexto'), false);
});

test('não aprova totais quando o parser não confirmou aprovação', () => {
  const envelope = criarEnvelopeValidacaoPdf(resultado({
    validacaoTotais: { aprovado: false }
  }), 2);
  assert.equal(envelope.validacao_totais_aprovada, false);
});

test('rejeita hash inválido', () => {
  assert.throws(() => criarEnvelopeValidacaoPdf(resultado({ hashArquivoSha256: 'xyz' }), 1), /Hash/);
});

test('rejeita quantidade de páginas inválida', () => {
  assert.throws(() => criarEnvelopeValidacaoPdf(resultado({ quantidadePaginas: 0 }), 1), /páginas/);
});

test('rejeita tentativa não gerada corretamente pelo servidor', () => {
  assert.throws(() => criarEnvelopeValidacaoPdf(resultado(), 0), /tentativa/);
});
