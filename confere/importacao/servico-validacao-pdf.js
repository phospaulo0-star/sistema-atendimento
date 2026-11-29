'use strict';

const { extrairPdf } = require('./leitor-pdf');
const { persistirValidacaoPdf } = require('./repositorio-validacao-pdf');

class ServicoValidacaoPdfError extends Error {
  constructor(codigo, mensagem, statusHttp = 409) {
    super(mensagem);
    this.name = 'ServicoValidacaoPdfError';
    this.codigo = codigo;
    this.statusHttp = statusHttp;
  }
}

function resumoSeguro(registro) {
  const e = registro.envelope;
  return {
    validacaoId: registro.id,
    tentativa: registro.tentativa,
    quantidadePaginas: e.quantidade_paginas,
    quantidadeRegistrosExtraidos: e.quantidade_registros_extraidos,
    quantidadeCelasIdentificadas: e.quantidade_celas_identificadas,
    quantidadePendencias: e.quantidade_pendencias,
    totaisAprovados: e.validacao_totais_aprovada,
    resumoTotais: e.resumo_totais,
    pendencias: e.pendencias_de_revisao
  };
}

/**
 * Valida um PDF no servidor e registra somente seu envelope técnico.
 * O buffer deve vir de armazenamento privado controlado pelo servidor;
 * nunca deve ser aceito como projeção/resultado de validação do navegador.
 * A rota chamadora deve fornecer ator e sessão derivados de req.auth.
 */
async function validarERegistrarTentativa({
  pool,
  servicoSenhasDiarias,
  ator,
  sessaoId,
  importacaoId,
  arquivoBuffer,
  parser = extrairPdf
}) {
  if (!pool?.connect || !pool?.query || !servicoSenhasDiarias?.exigirValidacao) {
    throw new TypeError('Pool PostgreSQL e serviço de senha diária são obrigatórios.');
  }
  if (!ator?.id || ator.ativo !== true || ator.perfil !== 'RESPONSAVEL_AREA' ||
      !Array.isArray(ator.areas) || !sessaoId || !importacaoId) {
    throw new ServicoValidacaoPdfError('SEM_PERMISSAO_VALIDAR_PDF',
      'Somente Responsável ativo e vinculado à área pode validar este PDF.', 403);
  }
  if (!Buffer.isBuffer(arquivoBuffer) || arquivoBuffer.length === 0) {
    throw new ServicoValidacaoPdfError('ARQUIVO_AUSENTE', 'Arquivo PDF não disponível no armazenamento do servidor.', 400);
  }

  // Pré-leitura curta: identifica a conta da área antes de processar o PDF.
  const pre = await pool.query(
    `SELECT i.id, i.area_id, i.arquivo_hash_sha256, i.status,
            a.conta_codigo, a.ativa
       FROM confere.importacoes i
       JOIN confere.areas a ON a.id = i.area_id
      WHERE i.id = $1`,
    [importacaoId]
  );
  const loteInicial = pre.rows[0];
  if (!loteInicial) throw new ServicoValidacaoPdfError('LOTE_NAO_ENCONTRADO', 'Importação não encontrada.', 404);
  if (loteInicial.ativa !== true || !ator.areas.includes(loteInicial.area_id)) {
    throw new ServicoValidacaoPdfError('SEM_VINCULO_AREA', 'Usuário não está autorizado para esta área.', 403);
  }
  if (!['RECEBIDA', 'EXTRAINDO', 'AGUARDANDO_REVISAO'].includes(loteInicial.status)) {
    throw new ServicoValidacaoPdfError('ESTADO_LOTE_INVALIDO', 'O lote não está disponível para validação técnica.');
  }

  const senhaDiariaValida = await servicoSenhasDiarias.exigirValidacao({
    sessaoId,
    contaCodigo: loteInicial.conta_codigo
  });
  if (!senhaDiariaValida) {
    throw new ServicoValidacaoPdfError('SENHA_DIARIA_NAO_VALIDADA',
      'A senha diária desta conta precisa estar validada nesta sessão.', 403);
  }

  // O parser trabalha somente no servidor. Nomes e linhas permanecem em memória.
  const resultadoParser = await parser(arquivoBuffer);
  const hashEsperado = String(loteInicial.arquivo_hash_sha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hashEsperado) ||
      resultadoParser.hashArquivoSha256 !== hashEsperado) {
    throw new ServicoValidacaoPdfError('HASH_ARQUIVO_DIVERGENTE',
      'O PDF armazenado não corresponde ao arquivo registrado no lote.');
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Revalida sob lock para impedir alteração do lote/área durante a extração.
    const atual = await client.query(
      `SELECT i.id, i.area_id, i.arquivo_hash_sha256, i.status,
              a.conta_codigo, a.ativa
         FROM confere.importacoes i
         JOIN confere.areas a ON a.id = i.area_id
        WHERE i.id = $1
        FOR UPDATE OF i`,
      [importacaoId]
    );
    const lote = atual.rows[0];
    if (!lote) throw new ServicoValidacaoPdfError('LOTE_NAO_ENCONTRADO', 'Importação não encontrada.', 404);
    if (lote.area_id !== loteInicial.area_id || lote.conta_codigo !== loteInicial.conta_codigo ||
        lote.ativa !== true || !ator.areas.includes(lote.area_id)) {
      throw new ServicoValidacaoPdfError('AREA_ALTERADA_OU_NAO_AUTORIZADA',
        'A área do lote mudou ou não está mais autorizada.', 403);
    }
    if (!['RECEBIDA', 'EXTRAINDO', 'AGUARDANDO_REVISAO'].includes(lote.status)) {
      throw new ServicoValidacaoPdfError('ESTADO_LOTE_INVALIDO', 'O lote deixou de estar disponível para validação.');
    }
    if (String(lote.arquivo_hash_sha256 || '').trim().toLowerCase() !== hashEsperado) {
      throw new ServicoValidacaoPdfError('HASH_LOTE_ALTERADO',
        'O arquivo do lote foi alterado durante a validação.');
    }

    const identidade = await client.query(
      `SELECT u.id
         FROM confere.usuarios u
         JOIN confere.sessoes s ON s.usuario_id = u.id
         JOIN confere.usuario_areas ua ON ua.usuario_id = u.id
        WHERE u.id = $1 AND u.ativo = TRUE
          AND u.perfil = 'RESPONSAVEL_AREA'
          AND ua.area_id = $2
          AND s.id = $3 AND s.revogada_em IS NULL
          AND (s.expira_em IS NULL OR s.expira_em > now())
        LIMIT 1`,
      [ator.id, lote.area_id, sessaoId]
    );
    if (identidade.rowCount !== 1) {
      throw new ServicoValidacaoPdfError('SESSAO_OU_VINCULO_REVOGADO',
        'A sessão ou o vínculo do Responsável não está mais ativo.', 403);
    }

    let registro;
    try {
      registro = await persistirValidacaoPdf(client, {
        importacaoId,
        atorId: ator.id,
        resultadoParser
      });
    } catch (error) {
      // A tabela depende da migration 007, ainda sujeita a revisão/aprovação.
      if (error?.code === '42P01' || /importacao_validacoes/.test(String(error?.message || ''))) {
        throw new ServicoValidacaoPdfError(
          'MIGRATION_VALIDACAO_PDF_PENDENTE',
          'O histórico de validação ainda não foi habilitado no banco de homologação.',
          503
        );
      }
      throw error;
    }
    await client.query('COMMIT');
    return resumoSeguro(registro);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { ServicoValidacaoPdfError, validarERegistrarTentativa };
