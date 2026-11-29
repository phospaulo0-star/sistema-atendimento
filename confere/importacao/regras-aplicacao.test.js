'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  RegraAplicacaoError,
  validarPreCondicoesAplicacao
} = require('./regras-aplicacao');

function contexto(overrides = {}) {
  const usuario = { id: 'u1', ativo: true, perfil: 'RESPONSAVEL_AREA', areas: ['a1'] };
  const area = { id: 'a1', ativa: true };
  const lote = {
    id: 'l1', area_id: 'a1', status: 'AGUARDANDO_REVISAO',
    arquivo_hash_sha256: 'a'.repeat(64), fotografia_base_id: 'f1'
  };
  const fotografiaVigente = { id: 'f1' };
  const paginas = [
    { numero_pagina: 1, quantidade_linhas: 1, status_extracao: 'PROCESSADA', processada_em: '2026-11-26T00:00:00Z' },
    { numero_pagina: 2, quantidade_linhas: 0, status_extracao: 'VAZIA_VALIDADA', processada_em: '2026-11-26T00:00:00Z' }
  ];
  const linhas = [{
    id: 'line1', pagina: 1, status_linha: 'APROVADA', decisao: 'INCLUIR',
    decidido_por: 'u1', decidido_em: '2026-11-26T00:00:00Z',
    aplicacao_status: 'NAO_APLICADA'
  }];
  const validacaoPdf = {
    validado: true,
    hash_arquivo_sha256: 'a'.repeat(64),
    quantidade_paginas: 2,
    validacao_totais_aprovada: true,
    pendencias_de_revisao: []
  };
  const confirmacaoCompletude = {
    confirmada: true,
    usuario_id: 'u-upload',
    usuario_ativo: true,
    perfil: 'CHEFE',
    areas: [],
    confirmado_em: '2026-11-26T00:00:00Z',
    quantidade_paginas: 2
  };
  return {
    usuario, area, lote, fotografiaVigente, paginas, linhas, confirmacaoCompletude, validacaoPdf,
    ...overrides
  };
}

function erroCodigo(fn, codigo) {
  assert.throws(fn, err => err instanceof RegraAplicacaoError && err.codigo === codigo);
}

test('aceita lote completo, revisado e comparado com fotografia vigente', () => {
  const r = validarPreCondicoesAplicacao(contexto());
  assert.equal(r.valido, true);
  assert.equal(r.quantidadePaginas, 2);
  assert.equal(r.quantidadeLinhas, 1);
});

test('nega usuário sem vínculo com a área', () => {
  const c = contexto({ usuario: { id: 'u1', ativo: true, perfil: 'RESPONSAVEL_AREA', areas: [] } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'USUARIO_SEM_VINCULO_AREA');
});

test('nega perfil diferente de Responsável da área', () => {
  const c = contexto({ usuario: { id: 'u1', ativo: true, perfil: 'CHEFE', areas: ['a1'] } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'PERFIL_SEM_PERMISSAO');
});

test('nega PDF sem confirmação de completude', () => {
  const c = contexto({ confirmacaoCompletude: { confirmada: false, usuario_id: 'u1', quantidade_paginas: 2 } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'COMPLETUDE_NAO_CONFIRMADA');
});

test('nega página faltante', () => {
  const c = contexto({ paginas: [contexto().paginas[0]] });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'CONTAGEM_PAGINAS_DIVERGENTE');
});

test('nega lacuna na sequência de páginas', () => {
  const c = contexto({ paginas: [
    { numero_pagina: 1, status_extracao: 'PROCESSADA', processada_em: 'x' },
    { numero_pagina: 3, status_extracao: 'PROCESSADA', processada_em: 'x' }
  ]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'NUMERACAO_PAGINA_INVALIDA');
});

test('nega página com falha', () => {
  const c = contexto({ paginas: [
    { numero_pagina: 1, status_extracao: 'PROCESSADA', processada_em: 'x' },
    { numero_pagina: 2, status_extracao: 'FALHA', processada_em: null }
  ]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'PAGINA_NAO_PROCESSADA');
});

test('nega fotografia-base obsoleta', () => {
  const c = contexto({ fotografiaVigente: { id: 'f2' } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'FOTOGRAFIA_BASE_OBSOLETA');
});

test('nega linha pendente', () => {
  const c = contexto({ linhas: [{ pagina: 1, status_linha: 'POSSIVEL_HOMONIMO', decisao: null }] });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'LINHA_PENDENTE');
});

test('nega exclusão sem justificativa', () => {
  const c = contexto({ linhas: [{
    pagina: 1, status_linha: 'APROVADA', decisao: 'EXCLUIR', decidido_por: 'u1',
    decidido_em: '2026-11-26T00:00:00Z', motivo_decisao: '  ',
    interno_sugerido_id: 'interno-1',
    aplicacao_status: 'NAO_APLICADA'
  }]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'EXCLUSAO_SEM_MOTIVO');
});

test('nega linha já aplicada', () => {
  const c = contexto({ linhas: [{
    pagina: 1, status_linha: 'APROVADA', decisao: 'IGNORAR', decidido_por: 'u1',
    decidido_em: '2026-11-26T00:00:00Z', aplicacao_status: 'APLICADA'
  }]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'LINHA_JA_APLICADA');
});

test('nega decisão registrada por usuário diferente do responsável autenticado', () => {
  const c = contexto({ linhas: [{
    id: 'line1', pagina: 1, status_linha: 'APROVADA', decisao: 'INCLUIR',
    decidido_por: 'outro-usuario', decidido_em: '2026-11-26T00:00:00Z',
    aplicacao_status: 'NAO_APLICADA'
  }]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'DECISAO_SEM_RESPONSAVEL');
});

test('nega contagem de linhas divergente entre página e extração', () => {
  const c = contexto({ paginas: [
    { numero_pagina: 1, quantidade_linhas: 0, status_extracao: 'PROCESSADA', processada_em: '2026-11-26T00:00:00Z' },
    { numero_pagina: 2, quantidade_linhas: 0, status_extracao: 'VAZIA_VALIDADA', processada_em: '2026-11-26T00:00:00Z' }
  ]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'CONTAGEM_LINHAS_DIVERGENTE');
});

test('nega decisão que exige interno sem cadastro de destino', () => {
  const c = contexto({ linhas: [{
    id: 'line1', pagina: 1, status_linha: 'APROVADA', decisao: 'MOVER',
    decidido_por: 'u1', decidido_em: '2026-11-26T00:00:00Z',
    aplicacao_status: 'NAO_APLICADA', interno_sugerido_id: null
  }]});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'INTERNO_ALVO_AUSENTE');
});


test('aceita confirmação do PDF por Chefe e aplicação por Responsável distinto', () => {
  const c = contexto();
  assert.equal(validarPreCondicoesAplicacao(c).valido, true);
});

test('aceita confirmação por Auxiliar para qualquer área', () => {
  const c = contexto({
    confirmacaoCompletude: {
      confirmada: true, usuario_id: 'aux1', usuario_ativo: true,
      perfil: 'AUXILIAR', areas: [], confirmado_em: '2026-11-26T00:00:00Z',
      quantidade_paginas: 2
    }
  });
  assert.equal(validarPreCondicoesAplicacao(c).valido, true);
});

test('nega confirmação por Responsável sem vínculo com a área', () => {
  const c = contexto({
    confirmacaoCompletude: {
      confirmada: true, usuario_id: 'resp2', usuario_ativo: true,
      perfil: 'RESPONSAVEL_AREA', areas: ['a2'],
      confirmado_em: '2026-11-26T00:00:00Z', quantidade_paginas: 2
    }
  });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'CONFIRMADOR_SEM_VINCULO_AREA');
});

test('nega confirmação por Administrador enquanto a permissão não estiver definida', () => {
  const c = contexto({
    confirmacaoCompletude: {
      confirmada: true, usuario_id: 'admin1', usuario_ativo: true,
      perfil: 'ADMINISTRADOR', areas: ['a1'],
      confirmado_em: '2026-11-26T00:00:00Z', quantidade_paginas: 2
    }
  });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'PERFIL_CONFIRMADOR_INVALIDO');
});

test('nega confirmação sem identificação ou data do operador', () => {
  const c = contexto({
    confirmacaoCompletude: {
      confirmada: true, usuario_id: '', usuario_ativo: true,
      perfil: 'CHEFE', confirmado_em: null, quantidade_paginas: 2
    }
  });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'ATOR_CONFIRMACAO_AUSENTE');
});


test('nega lote sem validação técnica persistida do PDF', () => {
  const c = contexto({ validacaoPdf: null });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'PDF_NAO_VALIDADO');
});

test('nega validação técnica de outro arquivo', () => {
  const c = contexto({ validacaoPdf: { ...contexto().validacaoPdf, hash_arquivo_sha256: 'b'.repeat(64) } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'HASH_VALIDACAO_DIVERGENTE');
});

test('nega totais divergentes ou não aprovados pelo parser', () => {
  const c = contexto({ validacaoPdf: { ...contexto().validacaoPdf, validacao_totais_aprovada: false } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'TOTAIS_PDF_NAO_APROVADOS');
});

test('nega pendências estruturais mesmo quando o lote está aguardando revisão', () => {
  const c = contexto({ validacaoPdf: {
    ...contexto().validacaoPdf,
    pendencias_de_revisao: [{ pagina: 2, motivo: 'PAGINA_SEM_TEXTO_UTIL' }]
  }});
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'PDF_COM_PENDENCIAS');
});

test('nega divergência entre páginas validadas e confirmadas pelo operador', () => {
  const c = contexto({ validacaoPdf: { ...contexto().validacaoPdf, quantidade_paginas: 3 } });
  erroCodigo(() => validarPreCondicoesAplicacao(c), 'PAGINAS_CONFIRMADAS_DIVERGENTES');
});
