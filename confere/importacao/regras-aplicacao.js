'use strict';

/**
 * Regras puras de pré-validação da aplicação de lote do CONFERE.
 *
 * Este módulo não acessa banco, não autentica sessão e não substitui
 * bloqueios/constraints/transação PostgreSQL. A API deve carregar os dados
 * sob lock e passar snapshots confiáveis do banco para esta função.
 */

const ESTADOS_PAGINA_VALIDOS = new Set(['PROCESSADA', 'VAZIA_VALIDADA']);
const DECISOES_FINAIS = new Set(['INCLUIR', 'ATUALIZAR', 'MOVER', 'EXCLUIR', 'IGNORAR', 'VINCULAR']);

class RegraAplicacaoError extends Error {
  constructor(codigo, mensagem, statusHttp = 409) {
    super(mensagem);
    this.name = 'RegraAplicacaoError';
    this.codigo = codigo;
    this.statusHttp = statusHttp;
  }
}

function falhar(codigo, mensagem, statusHttp) {
  throw new RegraAplicacaoError(codigo, mensagem, statusHttp);
}

function exigir(condicao, codigo, mensagem, statusHttp) {
  if (!condicao) falhar(codigo, mensagem, statusHttp);
}

/**
 * Recebe exclusivamente dados já consultados no servidor, dentro da
 * transação e depois dos locks. Não passar diretamente req.body.
 */
function validarPreCondicoesAplicacao({
  usuario,
  area,
  lote,
  fotografiaVigente,
  paginas,
  linhas,
  confirmacaoCompletude,
  validacaoPdf
}) {
  exigir(usuario && usuario.ativo === true, 'USUARIO_INATIVO', 'Usuário inexistente ou inativo.', 403);
  exigir(usuario.perfil === 'RESPONSAVEL_AREA', 'PERFIL_SEM_PERMISSAO', 'Somente o Responsável da área pode aplicar este lote.', 403);
  exigir(area && area.ativa === true, 'AREA_INATIVA', 'Área inexistente ou inativa.', 409);
  exigir(Array.isArray(usuario.areas) && usuario.areas.includes(area.id),
    'USUARIO_SEM_VINCULO_AREA', 'Usuário não está vinculado à área deste lote.', 403);

  exigir(lote && lote.area_id === area.id, 'LOTE_AREA_DIVERGENTE', 'O lote não pertence à área informada.', 409);
  exigir(lote.status === 'AGUARDANDO_REVISAO', 'ESTADO_LOTE_INVALIDO', 'O lote não está aguardando revisão.', 409);
  exigir(typeof lote.arquivo_hash_sha256 === 'string' && /^[a-f0-9]{64}$/i.test(lote.arquivo_hash_sha256),
    'HASH_LOTE_INVALIDO', 'O hash do arquivo do lote está ausente ou inválido.', 409);

  // Resultado confiável do parser, persistido pelo servidor no lote. Não aceitar
  // flags enviadas pelo navegador nem inferir aprovação apenas pelo status do lote.
  exigir(validacaoPdf && validacaoPdf.validado === true,
    'PDF_NAO_VALIDADO', 'O PDF ainda não possui validação técnica concluída.', 409);
  exigir(validacaoPdf.hash_arquivo_sha256 === lote.arquivo_hash_sha256,
    'HASH_VALIDACAO_DIVERGENTE', 'A validação técnica não corresponde ao arquivo deste lote.', 409);
  exigir(Number.isInteger(validacaoPdf.quantidade_paginas) && validacaoPdf.quantidade_paginas > 0,
    'PAGINAS_VALIDACAO_INVALIDAS', 'A validação técnica não confirmou a quantidade de páginas.', 409);
  exigir(validacaoPdf.quantidade_paginas === confirmacaoCompletude?.quantidade_paginas,
    'PAGINAS_CONFIRMADAS_DIVERGENTES', 'A quantidade de páginas confirmada diverge da validação técnica.', 409);
  exigir(validacaoPdf.validacao_totais_aprovada === true,
    'TOTAIS_PDF_NAO_APROVADOS', 'Os totais do PDF não foram validados ou apresentam divergências.', 409);
  exigir(Array.isArray(validacaoPdf.pendencias_de_revisao) && validacaoPdf.pendencias_de_revisao.length === 0,
    'PDF_COM_PENDENCIAS', 'O PDF possui pendências técnicas ou estruturais não resolvidas.', 409);

  exigir(confirmacaoCompletude && confirmacaoCompletude.confirmada === true,
    'COMPLETUDE_NAO_CONFIRMADA', 'A completude do PDF ainda não foi confirmada.', 409);
  // O operador que enviou e confirmou o PDF pode ser Chefe/Auxiliar ou
  // Responsável da área. Ele não precisa ser o mesmo Responsável que aplica.
  exigir(typeof confirmacaoCompletude.usuario_id === 'string' && confirmacaoCompletude.usuario_id.length > 0,
    'ATOR_CONFIRMACAO_AUSENTE', 'A confirmação de completude não possui operador identificado.', 409);
  exigir(confirmacaoCompletude.usuario_ativo === true,
    'ATOR_CONFIRMACAO_INATIVO', 'O operador que confirmou a completude está inativo.', 403);
  exigir(['RESPONSAVEL_AREA', 'CHEFE', 'AUXILIAR'].includes(confirmacaoCompletude.perfil),
    'PERFIL_CONFIRMADOR_INVALIDO', 'O perfil do operador não tem permissão para confirmar o envio do PDF.', 403);
  if (confirmacaoCompletude.perfil === 'RESPONSAVEL_AREA') {
    exigir(Array.isArray(confirmacaoCompletude.areas) && confirmacaoCompletude.areas.includes(area.id),
      'CONFIRMADOR_SEM_VINCULO_AREA', 'O operador que confirmou o PDF não está vinculado à área.', 403);
  }
  exigir(confirmacaoCompletude.confirmado_em,
    'DATA_CONFIRMACAO_AUSENTE', 'A confirmação de completude não possui data registrada pelo servidor.', 409);
  exigir(Number.isInteger(confirmacaoCompletude.quantidade_paginas) && confirmacaoCompletude.quantidade_paginas > 0,
    'TOTAL_PAGINAS_INVALIDO', 'A quantidade total de páginas não foi validada.', 409);

  exigir(Array.isArray(paginas), 'PAGINAS_AUSENTES', 'Não foi possível validar as páginas do PDF.', 409);
  const total = confirmacaoCompletude.quantidade_paginas;
  exigir(paginas.length === total, 'CONTAGEM_PAGINAS_DIVERGENTE', 'A quantidade de páginas processadas não corresponde ao total validado.', 409);

  const numeros = new Set();
  const contagemLinhasPorPagina = new Map();
  for (const pagina of paginas) {
    exigir(Number.isInteger(pagina.numero_pagina) && pagina.numero_pagina >= 1 && pagina.numero_pagina <= total,
      'NUMERACAO_PAGINA_INVALIDA', 'Há página com numeração inválida.', 409);
    exigir(!numeros.has(pagina.numero_pagina), 'PAGINA_DUPLICADA', 'Há página duplicada no lote.', 409);
    numeros.add(pagina.numero_pagina);
    exigir(ESTADOS_PAGINA_VALIDOS.has(pagina.status_extracao),
      'PAGINA_NAO_PROCESSADA', 'Todas as páginas precisam estar processadas ou validadas como vazias.', 409);
    exigir(pagina.processada_em, 'PAGINA_SEM_DATA_PROCESSAMENTO', 'Há página sem confirmação de processamento.', 409);
    contagemLinhasPorPagina.set(pagina.numero_pagina, 0);
    if (pagina.status_extracao === 'VAZIA_VALIDADA') {
      exigir(pagina.quantidade_linhas === 0, 'PAGINA_VAZIA_COM_LINHAS', 'Página validada como vazia não pode declarar linhas extraídas.', 409);
    }
  }
  for (let n = 1; n <= total; n++) {
    exigir(numeros.has(n), 'LACUNA_PAGINACAO', 'A sequência de páginas contém lacuna.', 409);
  }

  const fotoIdAtual = fotografiaVigente ? fotografiaVigente.id : null;
  const fotoIdBase = lote.fotografia_base_id || null;
  exigir(fotoIdAtual === fotoIdBase, 'FOTOGRAFIA_BASE_OBSOLETA',
    'A relação da área foi atualizada desde a conciliação. É necessário conciliar o lote novamente.', 409);

  exigir(Array.isArray(linhas) && linhas.length > 0, 'LINHAS_AUSENTES', 'O lote não possui linhas para revisão.', 409);
  for (const linha of linhas) {
    exigir(Number.isInteger(linha.pagina) && contagemLinhasPorPagina.has(linha.pagina),
      'LINHA_SEM_PAGINA_VALIDA', 'Há linha extraída sem página física válida.', 409);
    contagemLinhasPorPagina.set(linha.pagina, contagemLinhasPorPagina.get(linha.pagina) + 1);
    exigir(linha.status_linha === 'APROVADA' && DECISOES_FINAIS.has(linha.decisao),
      'LINHA_PENDENTE', 'Há linha sem decisão final aprovada.', 409);
    exigir(linha.decidido_por === usuario.id && linha.decidido_em,
      'DECISAO_SEM_RESPONSAVEL', 'A decisão precisa estar registrada pelo Responsável autenticado, com data.', 409);
    if (['ATUALIZAR', 'MOVER', 'EXCLUIR', 'VINCULAR'].includes(linha.decisao)) {
      exigir(Boolean(linha.interno_sugerido_id), 'INTERNO_ALVO_AUSENTE',
        'Esta decisão exige a identificação do cadastro interno de destino.', 409);
    }
    if (linha.decisao === 'EXCLUIR') {
      exigir(typeof linha.motivo_decisao === 'string' && linha.motivo_decisao.trim().length > 0,
        'EXCLUSAO_SEM_MOTIVO', 'Toda exclusão lógica exige justificativa.', 409);
    }
    exigir(linha.aplicacao_status !== 'APLICADA',
      'LINHA_JA_APLICADA', 'O lote contém linha já aplicada; verificar idempotência antes de continuar.', 409);
  }
  for (const pagina of paginas) {
    exigir(contagemLinhasPorPagina.get(pagina.numero_pagina) === pagina.quantidade_linhas,
      'CONTAGEM_LINHAS_DIVERGENTE', 'A quantidade de linhas extraídas não confere com o registro da página.', 409);
  }

  return {
    valido: true,
    areaId: area.id,
    loteId: lote.id,
    quantidadePaginas: total,
    quantidadeLinhas: linhas.length,
    fotografiaBaseId: fotoIdBase
  };
}

module.exports = {
  RegraAplicacaoError,
  validarPreCondicoesAplicacao
};
