'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  persistirValidacaoPdf,
  projetarValidacaoParaAplicacao,
  ValidacaoPdfRepositoryError
} = require('./repositorio-validacao-pdf');

function parser(overrides = {}) {
  return {
    nomeMotor: 'pdfjs-dist',
    versaoMotor: '4.10.38',
    hashArquivoSha256: 'a'.repeat(64),
    quantidadePaginas: 2,
    quantidadeRegistrosExtraidos: 4,
    celasIdentificadas: [1, 2],
    validacaoTotais: { aprovado: true, totalPavilhaoDeclarado: 4, totalExtraido: 4, somaTotaisCelas: 4 },
    pendenciasDeRevisao: [],
    ...overrides
  };
}

function fakeClient({ hash = 'a'.repeat(64), status = 'AGUARDANDO_REVISAO', ultima = 0 } = {}) {
  const calls = [];
  const client = {
    calls,
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('FROM confere.importacoes')) {
        return { rows: [{ id: 'batch-1', arquivo_hash_sha256: hash, status }] };
      }
      if (sql.includes('MAX(tentativa)')) return { rows: [{ ultima_tentativa: ultima }] };
      if (sql.includes('INSERT INTO confere.importacao_validacoes')) {
        return { rows: [{
          id: 'validation-1', importacao_id: values[0], validada_por: values[1],
          tentativa: values[2], hash_arquivo_sha256: values[3],
          validacao_tecnica_concluida: values[6], quantidade_paginas: values[7],
          validacao_totais_aprovada: values[11],
          quantidade_pendencias: JSON.parse(values[13]).length,
          resumo_totais: JSON.parse(values[12]),
          pendencias_de_revisao: JSON.parse(values[13]),
          validada_em: '2026-11-29T00:00:00Z'
        }] };
      }
      throw new Error('Consulta inesperada no teste.');
    }
  };
  return client;
}

test('persiste envelope sanitizado com tentativa sequencial e operador', async () => {
  const client = fakeClient({ ultima: 2 });
  const resultado = await persistirValidacaoPdf(client, {
    importacaoId: 'batch-1', atorId: 'user-1', resultadoParser: parser({
      pendenciasDeRevisao: [{ pagina: 1, motivo: 'PAGINA_SEM_TEXTO_UTIL', nome: 'NOME QUE NÃO PODE SER PERSISTIDO' }]
    })
  });
  assert.equal(resultado.tentativa, 3);
  assert.equal(resultado.validada_por, 'user-1');
  assert.equal(client.calls.length, 3);
  assert.match(client.calls[0].sql, /FOR UPDATE/);
  assert.equal(client.calls[2].values[2], 3);
  assert.equal(client.calls[2].values[13].includes('NOME QUE NÃO PODE SER PERSISTIDO'), false);
});

test('rejeita PDF cujo hash não corresponde ao lote', async () => {
  const client = fakeClient();
  await assert.rejects(
    persistirValidacaoPdf(client, {
      importacaoId: 'batch-1', atorId: 'user-1',
      resultadoParser: parser({ hashArquivoSha256: 'b'.repeat(64) })
    }),
    err => err instanceof ValidacaoPdfRepositoryError && err.codigo === 'HASH_ARQUIVO_DIVERGENTE'
  );
  assert.equal(client.calls.length, 1);
});

test('não aceita nova validação para lote aplicado ou cancelado', async () => {
  const client = fakeClient({ status: 'APLICADA' });
  await assert.rejects(
    persistirValidacaoPdf(client, {
      importacaoId: 'batch-1', atorId: 'user-1', resultadoParser: parser()
    }),
    err => err instanceof ValidacaoPdfRepositoryError && err.codigo === 'LOTE_FECHADO'
  );
  assert.equal(client.calls.length, 1);
});

test('projeta registro persistido para as pré-condições sem confiar no cliente', () => {
  const validacao = projetarValidacaoParaAplicacao({
    validacao_tecnica_concluida: true,
    hash_arquivo_sha256: 'A'.repeat(64),
    quantidade_paginas: '2',
    validacao_totais_aprovada: true,
    pendencias_de_revisao: []
  });
  assert.deepEqual(validacao, {
    validado: true,
    hash_arquivo_sha256: 'a'.repeat(64),
    quantidade_paginas: 2,
    validacao_totais_aprovada: true,
    pendencias_de_revisao: []
  });
});

test('projeção ausente não libera aplicação', () => {
  assert.equal(projetarValidacaoParaAplicacao(null), null);
});
