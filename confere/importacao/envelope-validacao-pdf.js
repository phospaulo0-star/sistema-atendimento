'use strict';

const CAMPOS_PENDENCIA_PERMITIDOS = new Set([
  'pagina', 'motivo', 'indices', 'paginas', 'cela',
  'declarado', 'extraido', 'totalDeclarado', 'somaTotaisCelas',
  'totalRegistros', 'indice'
]);

function sanitizarPendencia(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return { motivo: 'PENDENCIA_SEM_DETALHE_ESTRUTURADO' };
  }
  const saida = {};
  for (const [chave, valor] of Object.entries(item)) {
    if (!CAMPOS_PENDENCIA_PERMITIDOS.has(chave)) continue;
    if (typeof valor === 'string' && chave === 'motivo') {
      saida.motivo = valor.slice(0, 100);
    } else if (typeof valor === 'number' && Number.isFinite(valor)) {
      saida[chave] = valor;
    } else if (Array.isArray(valor) && valor.every(Number.isInteger)) {
      saida[chave] = valor.slice(0, 500);
    }
  }
  if (!saida.motivo) saida.motivo = 'PENDENCIA_SEM_CODIGO';
  return saida;
}

/**
 * Converte o resultado do parser em envelope mínimo para persistência.
 * Não persiste texto extraído, nomes, linhas brutas, RGI ou conteúdo pessoal.
 * A tentativa é gerada pelo servidor, nunca pelo navegador.
 */
function criarEnvelopeValidacaoPdf(resultado, tentativa) {
  if (!resultado || typeof resultado !== 'object') {
    throw new TypeError('Resultado do parser ausente.');
  }
  if (!Number.isInteger(tentativa) || tentativa < 1) {
    throw new TypeError('Número de tentativa inválido.');
  }
  const hash = String(resultado.hashArquivoSha256 || '').toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    throw new TypeError('Hash do arquivo inválido.');
  }
  if (!Number.isInteger(resultado.quantidadePaginas) || resultado.quantidadePaginas < 1) {
    throw new TypeError('Quantidade de páginas inválida.');
  }
  const pendenciasOriginais = Array.isArray(resultado.pendenciasDeRevisao)
    ? resultado.pendenciasDeRevisao : [];
  const pendencias = pendenciasOriginais.map(sanitizarPendencia);
  const totais = resultado.validacaoTotais || {};
  const numeroOuNulo = valor => Number.isFinite(valor) ? valor : null;

  return {
    tentativa,
    hash_arquivo_sha256: hash,
    nome_motor: String(resultado.nomeMotor || 'desconhecido').slice(0, 80),
    versao_motor: String(resultado.versaoMotor || 'desconhecida').slice(0, 40),
    validacao_tecnica_concluida: true,
    quantidade_paginas: resultado.quantidadePaginas,
    quantidade_registros_extraidos: Number.isInteger(resultado.quantidadeRegistrosExtraidos)
      ? resultado.quantidadeRegistrosExtraidos : 0,
    quantidade_celas_identificadas: Array.isArray(resultado.celasIdentificadas)
      ? resultado.celasIdentificadas.length : 0,
    quantidade_pendencias: pendencias.length,
    validacao_totais_aprovada: totais.aprovado === true,
    resumo_totais: {
      total_pavilhao_declarado: numeroOuNulo(totais.totalPavilhaoDeclarado),
      total_extraido: numeroOuNulo(totais.totalExtraido),
      soma_totais_celas: numeroOuNulo(totais.somaTotaisCelas)
    },
    pendencias_de_revisao: pendencias
  };
}

module.exports = { criarEnvelopeValidacaoPdf, sanitizarPendencia };
