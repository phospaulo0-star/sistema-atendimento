'use strict';

const { criarEnvelopeValidacaoPdf } = require('./envelope-validacao-pdf');

class ValidacaoPdfRepositoryError extends Error {
  constructor(codigo, mensagem, statusHttp = 409) {
    super(mensagem);
    this.name = 'ValidacaoPdfRepositoryError';
    this.codigo = codigo;
    this.statusHttp = statusHttp;
  }
}

/**
 * Persiste uma tentativa dentro da transação aberta pelo chamador.
 * O chamador deve autenticar o ator e iniciar/encerrar BEGIN/COMMIT/ROLLBACK.
 * O lock da importação serializa a numeração das tentativas.
 */
async function persistirValidacaoPdf(client, { importacaoId, atorId, resultadoParser }) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('Cliente PostgreSQL transacional inválido.');
  }
  if (!importacaoId || !atorId) {
    throw new TypeError('Importação e operador são obrigatórios.');
  }

  const loteResult = await client.query(
    `SELECT id, arquivo_hash_sha256, status
       FROM confere.importacoes
      WHERE id = $1
      FOR UPDATE`,
    [importacaoId]
  );
  const lote = loteResult.rows[0];
  if (!lote) throw new ValidacaoPdfRepositoryError('LOTE_NAO_ENCONTRADO', 'Importação não encontrada.', 404);
  if (lote.status === 'APLICADA' || lote.status === 'CANCELADA') {
    throw new ValidacaoPdfRepositoryError('LOTE_FECHADO', 'Não é possível validar novamente um lote encerrado.');
  }

  const hashParser = String(resultadoParser?.hashArquivoSha256 || '').toLowerCase();
  const hashLote = String(lote.arquivo_hash_sha256 || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hashLote) || hashParser !== hashLote) {
    throw new ValidacaoPdfRepositoryError(
      'HASH_ARQUIVO_DIVERGENTE',
      'O PDF validado não corresponde ao arquivo registrado nesta importação.'
    );
  }

  const tentativaResult = await client.query(
    `SELECT COALESCE(MAX(tentativa), 0)::integer AS ultima_tentativa
       FROM confere.importacao_validacoes
      WHERE importacao_id = $1`,
    [importacaoId]
  );
  const tentativa = tentativaResult.rows[0].ultima_tentativa + 1;
  const envelope = criarEnvelopeValidacaoPdf(resultadoParser, tentativa);

  const insert = await client.query(
    `INSERT INTO confere.importacao_validacoes (
       importacao_id, validada_por, tentativa, hash_arquivo_sha256,
       nome_motor, versao_motor, validacao_tecnica_concluida,
       quantidade_paginas, quantidade_registros_extraidos,
       quantidade_celas_identificadas, quantidade_pendencias,
       validacao_totais_aprovada, resumo_totais, pendencias_de_revisao
     ) VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14::jsonb
     )
     RETURNING id, importacao_id, validada_por, tentativa,
       hash_arquivo_sha256, validacao_tecnica_concluida,
       quantidade_paginas, validacao_totais_aprovada,
       quantidade_pendencias, resumo_totais, pendencias_de_revisao, validada_em`,
    [
      importacaoId, atorId, envelope.tentativa, envelope.hash_arquivo_sha256,
      envelope.nome_motor, envelope.versao_motor, envelope.validacao_tecnica_concluida,
      envelope.quantidade_paginas, envelope.quantidade_registros_extraidos,
      envelope.quantidade_celas_identificadas, envelope.quantidade_pendencias,
      envelope.validacao_totais_aprovada, JSON.stringify(envelope.resumo_totais),
      JSON.stringify(envelope.pendencias_de_revisao)
    ]
  );

  return { ...insert.rows[0], envelope };
}

/**
 * Projeção interna para regras-aplicacao.js. Nunca recebe dados do navegador.
 */
function projetarValidacaoParaAplicacao(registro) {
  if (!registro) return null;
  const pendencias = registro.pendencias_de_revisao;
  return {
    validado: registro.validacao_tecnica_concluida === true,
    hash_arquivo_sha256: String(registro.hash_arquivo_sha256 || '').trim().toLowerCase(),
    quantidade_paginas: Number(registro.quantidade_paginas),
    validacao_totais_aprovada: registro.validacao_totais_aprovada === true,
    pendencias_de_revisao: Array.isArray(pendencias) ? pendencias : null
  };
}

module.exports = {
  ValidacaoPdfRepositoryError,
  persistirValidacaoPdf,
  projetarValidacaoParaAplicacao
};
