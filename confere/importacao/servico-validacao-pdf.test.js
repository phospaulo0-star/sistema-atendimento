'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validarERegistrarTentativa,
  ServicoValidacaoPdfError
} = require('./servico-validacao-pdf');

const hash = 'a'.repeat(64);
const ator = { id: 'user-1', ativo: true, perfil: 'RESPONSAVEL_AREA', areas: ['area-1'] };
const parserOk = async () => ({
  nomeMotor: 'pdfjs-dist',
  versaoMotor: '4.10.38',
  hashArquivoSha256: hash,
  quantidadePaginas: 1,
  quantidadeRegistrosExtraidos: 2,
  celasIdentificadas: [1],
  validacaoTotais: { aprovado: true, totalPavilhaoDeclarado: 2, totalExtraido: 2, somaTotaisCelas: 2 },
  pendenciasDeRevisao: [],
  // Dados pessoais simulados: nunca devem sair no resumo da API.
  registrosExtraidos: [{ nome: 'DADO PESSOAL FICTÍCIO' }]
});

function fakePool({ areaId = 'area-1', ativo = true, status = 'AGUARDANDO_REVISAO', identidade = true } = {}) {
  const chamadas = [];
  const lote = { id: 'batch-1', area_id: areaId, arquivo_hash_sha256: hash, status, conta_codigo: 'A', ativa: ativo };
  const client = {
    async query(sql, values) {
      chamadas.push({ sql, values, transacao: true });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [], rowCount: 0 };
      if (sql.includes('FROM confere.importacoes i') && sql.includes('FOR UPDATE')) return { rows: [lote], rowCount: 1 };
      if (sql.includes('FROM confere.usuarios u')) return { rows: identidade ? [{ id: 'user-1' }] : [], rowCount: identidade ? 1 : 0 };
      if (sql.includes('FROM confere.importacoes') && sql.includes('FOR UPDATE')) return { rows: [{ id: 'batch-1', arquivo_hash_sha256: hash, status }], rowCount: 1 };
      if (sql.includes('MAX(tentativa)')) return { rows: [{ ultima_tentativa: 0 }], rowCount: 1 };
      if (sql.includes('INSERT INTO confere.importacao_validacoes')) return { rows: [{
        id: 'validation-1', importacao_id: values[0], validada_por: values[1],
        tentativa: values[2], hash_arquivo_sha256: values[3],
        validacao_tecnica_concluida: values[6], quantidade_paginas: values[7],
        validacao_totais_aprovada: values[11], quantidade_pendencias: 0,
        resumo_totais: JSON.parse(values[12]), pendencias_de_revisao: [],
        validada_em: '2026-11-29T00:00:00Z'
      }], rowCount: 1 };
      throw new Error('Consulta inesperada: ' + sql);
    },
    release() {}
  };
  const pool = {
    chamadas,
    async query(sql, values) {
      chamadas.push({ sql, values, transacao: false });
      if (sql.includes('FROM confere.importacoes i')) return { rows: [lote], rowCount: 1 };
      throw new Error('Consulta pool inesperada: ' + sql);
    },
    async connect() { return client; }
  };
  return pool;
}

test('valida PDF no servidor, verifica sessão/vínculo e retorna somente resumo sanitizado', async () => {
  const pool = fakePool();
  const servicoSenhasDiarias = { async exigirValidacao(args) {
    assert.deepEqual(args, { sessaoId: 'session-1', contaCodigo: 'A' });
    return true;
  } };
  const resumo = await validarERegistrarTentativa({
    pool, servicoSenhasDiarias, ator, sessaoId: 'session-1',
    importacaoId: 'batch-1', arquivoBuffer: Buffer.from('%PDF-'),
    parser: parserOk
  });
  assert.equal(resumo.validacaoId, 'validation-1');
  assert.equal(resumo.tentativa, 1);
  assert.equal(resumo.quantidadeRegistrosExtraidos, 2);
  assert.equal(JSON.stringify(resumo).includes('DADO PESSOAL FICTÍCIO'), false);
  assert.ok(pool.chamadas.some(c => c.sql === 'COMMIT'));
});

test('nega perfil diferente de Responsável antes de consultar o lote', async () => {
  const pool = fakePool();
  await assert.rejects(validarERegistrarTentativa({
    pool, servicoSenhasDiarias: { exigirValidacao: async () => true },
    ator: { ...ator, perfil: 'CHEFE' }, sessaoId: 'session-1',
    importacaoId: 'batch-1', arquivoBuffer: Buffer.from('%PDF-'), parser: parserOk
  }), e => e instanceof ServicoValidacaoPdfError && e.statusHttp === 403);
  assert.equal(pool.chamadas.length, 0);
});

test('nega Responsável sem vínculo com a área do lote', async () => {
  const pool = fakePool();
  await assert.rejects(validarERegistrarTentativa({
    pool, servicoSenhasDiarias: { exigirValidacao: async () => true },
    ator: { ...ator, areas: ['area-2'] }, sessaoId: 'session-1',
    importacaoId: 'batch-1', arquivoBuffer: Buffer.from('%PDF-'), parser: parserOk
  }), e => e.codigo === 'SEM_VINCULO_AREA');
});

test('exige senha diária validada para a conta da área', async () => {
  const pool = fakePool();
  await assert.rejects(validarERegistrarTentativa({
    pool, servicoSenhasDiarias: { exigirValidacao: async () => false },
    ator, sessaoId: 'session-1', importacaoId: 'batch-1',
    arquivoBuffer: Buffer.from('%PDF-'), parser: parserOk
  }), e => e.codigo === 'SENHA_DIARIA_NAO_VALIDADA');
});

test('faz rollback se a sessão ou o vínculo foram revogados durante a extração', async () => {
  const pool = fakePool({ identidade: false });
  await assert.rejects(validarERegistrarTentativa({
    pool, servicoSenhasDiarias: { exigirValidacao: async () => true },
    ator, sessaoId: 'session-1', importacaoId: 'batch-1',
    arquivoBuffer: Buffer.from('%PDF-'), parser: parserOk
  }), e => e.codigo === 'SESSAO_OU_VINCULO_REVOGADO');
  assert.ok(pool.chamadas.some(c => c.sql === 'ROLLBACK'));
});

test('não persiste resultado quando o hash do arquivo diverge', async () => {
  const pool = fakePool();
  await assert.rejects(validarERegistrarTentativa({
    pool, servicoSenhasDiarias: { exigirValidacao: async () => true },
    ator, sessaoId: 'session-1', importacaoId: 'batch-1',
    arquivoBuffer: Buffer.from('%PDF-'),
    parser: async () => ({ ...await parserOk(), hashArquivoSha256: 'b'.repeat(64) })
  }), e => e.codigo === 'HASH_ARQUIVO_DIVERGENTE');
  assert.equal(pool.chamadas.some(c => c.sql?.includes('INSERT INTO confere.importacao_validacoes')), false);
});
test('retorna indisponibilidade controlada quando a migration 007 não foi aplicada', async () => {
  const pool = fakePool();
  const client = await pool.connect();
  const originalQuery = client.query.bind(client);
  client.query = async (sql, values) => {
    if (sql.includes('INSERT INTO confere.importacao_validacoes')) {
      const error = new Error('relation confere.importacao_validacoes does not exist');
      error.code = '42P01';
      throw error;
    }
    return originalQuery(sql, values);
  };
  pool.connect = async () => client;
  await assert.rejects(validarERegistrarTentativa({
    pool, servicoSenhasDiarias: { exigirValidacao: async () => true },
    ator, sessaoId: 'session-1', importacaoId: 'batch-1',
    arquivoBuffer: Buffer.from('%PDF-'), parser: parserOk
  }), e => e.codigo === 'MIGRATION_VALIDACAO_PDF_PENDENTE' && e.statusHttp === 503);
  assert.ok(pool.chamadas.some(c => c.sql === 'ROLLBACK'));
});
