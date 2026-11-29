'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  agruparItensEmLinhas,
  identificarEstruturaDaPagina,
  validarTotaisPorCela,
  validarTotalGeralPavilhao,
  extrairTotalGeralDeclarado,
  extrairPdf,
  extrairRegistrosDasLinhas,
  identificarLinhasComDataSemNome,
  identificarRegistrosDuplicados,
  identificarPaginasDuplicadas,
  identificarPaginasComDimensoesDivergentes,
  normalizarRotacaoPagina,
  aplicarPendenciasNaValidacao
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
    {
      texto: 'CELA SOLARIO 001 UNICO',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: 'SOLARIO', x: 34 },
        { texto: '001', x: 66 },
        { texto: 'UNICO', x: 82 }
      ]
    },
    { texto: 'TOTAL CELA....: 12' },
    { texto: 'CELA 002' },
    { texto: 'TOTAL CELA....: 10' }
  ]);
  assert.deepEqual(resultado.celas, [1, 2]);
  assert.deepEqual(resultado.totais, [
    { cela: 1, quantidade: 12 },
    { cela: 2, quantidade: 10 }
  ]);
  assert.equal(resultado.ultimaCela, 2);
});

test('não aceita cela zero como cabeçalho válido', () => {
  const resultado = identificarEstruturaDaPagina([{
    texto: 'CELA 000',
    itens: [
      { texto: 'CELA', x: 31 },
      { texto: '000', x: 66 }
    ]
  }]);
  assert.deepEqual(resultado.celas, []);
  assert.deepEqual(resultado.pendenciasEstrutura, [{
    pagina: null,
    motivo: 'CABECALHO_CELA_AMBIGUO_OU_INVALIDO'
  }]);
  assert.equal(resultado.ultimaCela, null);
});

test('bloqueia cabeçalho de cela com mais de um número candidato', () => {
  const resultado = identificarEstruturaDaPagina([{
    texto: 'CELA 014 015',
    itens: [
      { texto: 'CELA', x: 31 },
      { texto: '014', x: 66 },
      { texto: '015', x: 90 }
    ]
  }]);
  assert.deepEqual(resultado.celas, []);
  assert.equal(resultado.pendenciasEstrutura[0].motivo, 'CABECALHO_CELA_AMBIGUO_OU_INVALIDO');
  assert.equal(resultado.ultimaCela, null);
});

test('mantém a cela da página anterior e associa corretamente o total na página seguinte', () => {
  const pagina1 = identificarEstruturaDaPagina([
    {
      texto: 'CELA 014',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: '014', x: 66 }
      ]
    }
  ]);
  const pagina2 = identificarEstruturaDaPagina([
    { texto: 'TOTAL CELA....: 8' }
  ], pagina1.ultimaCela);
  assert.equal(pagina1.ultimaCela, 14);
  assert.deepEqual(pagina2.totais, [{ cela: 14, quantidade: 8 }]);
  assert.equal(pagina2.ultimaCela, 14);
});

test('soma subtotais da mesma cela quando ela continua em páginas diferentes', () => {
  const pagina1 = identificarEstruturaDaPagina([
    { texto: 'CELA 014', itens: [
      { texto: 'CELA', x: 31 },
      { texto: '014', x: 66 }
    ] },
    { texto: 'TOTAL CELA....: 5' }
  ]);
  const pagina2 = identificarEstruturaDaPagina([
    { texto: 'TOTAL CELA....: 3' }
  ], pagina1.ultimaCela);
  const validacao = validarTotaisPorCela(
    [...pagina1.totais, ...pagina2.totais],
    Array.from({ length: 8 }, () => ({ cela: '014' })),
    [...pagina1.celas, ...pagina2.celas]
  );
  assert.equal(validacao.divergenciasTotais.length, 0);
  assert.equal(validacao.quantidadePorCela.get('014'), 8);
});

test('confere totais por cela e identifica cela extraída sem total declarado', () => {
  const resultado = validarTotaisPorCela(
    [{ cela: 1, quantidade: 2 }, { cela: 2, quantidade: 1 }],
    [
      { cela: '001', nome: 'Nome fictício 1' },
      { cela: '001', nome: 'Nome fictício 2' },
      { cela: '002', nome: 'Nome fictício 3' },
      { cela: '003', nome: 'Nome fictício 4', pagina: 3 }
    ]
  );
  assert.deepEqual(resultado.divergenciasTotais, [{
    cela: '003',
    declarado: null,
    extraido: 1,
    motivo: 'TOTAL_CELA_NAO_INFORMADO'
  }]);
  assert.deepEqual(resultado.registrosSemCela, []);
});

test('detecta cela identificada no PDF sem total declarado mesmo sem registros extraídos', () => {
  const resultado = validarTotaisPorCela([], [], [1, 2]);
  assert.deepEqual(resultado.divergenciasTotais, [
    {
      cela: '001',
      declarado: null,
      extraido: 0,
      motivo: 'TOTAL_CELA_NAO_INFORMADO'
    },
    {
      cela: '002',
      declarado: null,
      extraido: 0,
      motivo: 'TOTAL_CELA_NAO_INFORMADO'
    }
  ]);
});

test('rejeita identificadores de cela inválidos em registros e totais', () => {
  const resultado = validarTotaisPorCela(
    [{ cela: '1000', quantidade: 2 }, { cela: '001', quantidade: 1 }],
    [{ cela: '1000', pagina: 3 }, { cela: '001', pagina: 3 }],
    ['000', '001']
  );
  assert.equal(resultado.registrosComCelaInvalida.length, 1);
  assert.equal(resultado.registrosComCelaInvalida[0].motivo, 'REGISTRO_COM_CELA_INVALIDA');
  assert.equal(resultado.registrosSemCela.length, 0);
  assert.equal(resultado.totaisDeclaradosPorCela.size, 1);
  assert.equal(resultado.totaisDeclaradosPorCela.get('001'), 1);
  assert.ok(resultado.divergenciasTotais.some((item) =>
    item.motivo === 'TOTAL_CELA_INVALIDO_OU_SEM_IDENTIFICACAO'
  ));
});

test('rejeita subtotal com quantidade ausente ou vazia', () => {
  const resultado = validarTotaisPorCela([
    { cela: '001', quantidade: null },
    { cela: '002', quantidade: '' },
    { cela: '003', quantidade: 0 }
  ], [], ['001', '002', '003']);
  assert.equal(resultado.totaisDeclaradosPorCela.size, 1);
  assert.equal(resultado.totaisDeclaradosPorCela.get('003'), 0);
  assert.ok(resultado.divergenciasTotais.some((item) =>
    item.motivo === 'TOTAL_CELA_INVALIDO_OU_SEM_IDENTIFICACAO'
  ));
  assert.equal(resultado.divergenciasTotais.filter((item) =>
    item.motivo === 'TOTAL_CELA_NAO_INFORMADO'
  ).length, 2);
});

test('identifica registro sem cela e impede validação silenciosa', () => {
  const resultado = validarTotaisPorCela(
    [{ cela: 1, quantidade: 1 }],
    [
      { cela: '001', nome: 'Nome fictício 1' },
      { cela: null, nome: 'Nome fictício 2', pagina: 4 }
    ]
  );
  assert.deepEqual(resultado.registrosSemCela, [{
    indice: 1,
    pagina: 4,
    motivo: 'REGISTRO_SEM_CELA'
  }]);
  assert.equal(resultado.divergenciasTotais.length, 0);
});

test('soma vários subtotais declarados para a mesma cela antes de comparar', () => {
  const resultado = validarTotaisPorCela(
    [
      { cela: 14, quantidade: 5 },
      { cela: 14, quantidade: 3 }
    ],
    Array.from({ length: 8 }, () => ({ cela: '014' })),
    [14]
  );
  assert.equal(resultado.divergenciasTotais.length, 0);
  assert.equal(resultado.totaisDeclaradosPorCela.get('014'), 8);
  assert.equal(resultado.quantidadePorCela.get('014'), 8);
});

test('sinaliza total de cela sem identificação válida', () => {
  const resultado = validarTotaisPorCela(
    [{ cela: null, quantidade: 4 }],
    []
  );
  assert.deepEqual(resultado.divergenciasTotais, [{
    cela: null,
    declarado: null,
    extraido: null,
    motivo: 'TOTAL_CELA_INVALIDO_OU_SEM_IDENTIFICACAO'
  }]);
});

test('mantém subtotal sem cela para revisão sem somá-lo ao total identificado', () => {
  const resultado = validarTotaisPorCela(
    [
      { cela: 1, quantidade: 2 },
      { cela: null, quantidade: 5 }
    ],
    [
      { cela: '001' },
      { cela: '001' }
    ],
    [1]
  );
  assert.equal(resultado.totaisDeclaradosPorCela.get('001'), 2);
  assert.equal(resultado.divergenciasTotais.length, 1);
  assert.equal(resultado.divergenciasTotais[0].motivo, 'TOTAL_CELA_INVALIDO_OU_SEM_IDENTIFICACAO');
});

test('detecta divergência quando o total declarado da cela não corresponde aos registros', () => {
  const resultado = validarTotaisPorCela(
    [{ cela: 7, quantidade: 2 }],
    [{ cela: '007', nome: 'Nome fictício' }]
  );
  assert.deepEqual(resultado.divergenciasTotais, [{
    cela: '007',
    declarado: 2,
    extraido: 1,
    motivo: 'DIVERGENCIA_TOTAL_CELA'
  }]);
});

test('extrai total geral declarado em linha própria', () => {
  assert.deepEqual(extrairTotalGeralDeclarado([
    { pagina: 11, texto: 'TOTAL PAVILHÃO: 400' }
  ]), {
    valor: 400,
    declaracoes: [{ valor: 400, pagina: 11 }],
    pendencias: []
  });
});

test('aceita repetição do mesmo total geral em páginas distintas', () => {
  const resultado = extrairTotalGeralDeclarado([
    { pagina: 10, texto: 'TOTAL PAVILHÃO: 400' },
    { pagina: 11, texto: 'TOTAL PAVILHÃO: 400' }
  ]);
  assert.equal(resultado.valor, 400);
  assert.equal(resultado.pendencias.length, 0);
});

test('bloqueia declarações conflitantes de total geral', () => {
  const resultado = extrairTotalGeralDeclarado([
    { pagina: 10, texto: 'TOTAL PAVILHÃO: 400' },
    { pagina: 11, texto: 'TOTAL PAVILHÃO: 399' }
  ]);
  assert.equal(resultado.valor, null);
  assert.equal(resultado.pendencias[0].motivo, 'DECLARACOES_TOTAL_PAVILHAO_DIVERGENTES');
});

test('não aceita ausência do total geral declarado', () => {
  const resultado = extrairTotalGeralDeclarado([{ pagina: 11, texto: 'FIM DO RELATÓRIO' }]);
  assert.equal(resultado.valor, null);
  assert.equal(resultado.pendencias[0].motivo, 'TOTAL_PAVILHAO_NAO_INFORMADO');
});

test('aprova total geral somente quando soma das celas e registros coincidem', () => {
  assert.deepEqual(validarTotalGeralPavilhao(400, 400, 400), {
    aprovado: true,
    pendencias: []
  });
});

test('identifica soma das celas diferente do total geral', () => {
  const resultado = validarTotalGeralPavilhao(400, 399, 400);
  assert.equal(resultado.aprovado, false);
  assert.equal(resultado.pendencias[0].motivo, 'SOMA_CELAS_DIVERGENTE_TOTAL_PAVILHAO');
});

test('identifica quantidade extraída diferente do total geral mesmo com soma das celas correta', () => {
  const resultado = validarTotalGeralPavilhao(400, 400, 399);
  assert.equal(resultado.aprovado, false);
  assert.equal(resultado.pendencias[0].motivo, 'QUANTIDADE_REGISTROS_DIVERGENTE_TOTAL_PAVILHAO');
});

test('bloqueia aprovação quando há declarações conflitantes de total geral', () => {
  const extracao = extrairTotalGeralDeclarado([
    { pagina: 10, texto: 'TOTAL PAVILHÃO: 400' },
    { pagina: 11, texto: 'TOTAL PAVILHÃO: 399' }
  ]);
  const validacao = {
    aprovado: true,
    totalPavilhaoDeclarado: extracao.valor,
    pendenciasTotalGeral: extracao.pendencias
  };
  const resultado = aplicarPendenciasNaValidacao(validacao, extracao.pendencias);
  assert.equal(resultado.aprovado, false);
  assert.equal(resultado.pendenciasTotalGeral[0].motivo, 'DECLARACOES_TOTAL_PAVILHAO_DIVERGENTES');
});

test('bloqueia validação quando o total geral do pavilhão não está informado', () => {
  const resultado = validarTotalGeralPavilhao(null, 400, 400);
  assert.equal(resultado.aprovado, false);
  assert.equal(resultado.pendencias[0].motivo, 'TOTAL_PAVILHAO_NAO_INFORMADO');
});

test('bloqueia aprovação quando existe linha pendente', () => {
  const validacao = {
    totalPavilhaoDeclarado: 400,
    totalExtraido: 400,
    somaTotaisCelas: 400,
    divergenciasTotais: [],
    aprovado: true
  };
  const resultado = aplicarPendenciasNaValidacao(validacao, [{
    pagina: 6,
    motivo: 'DATA_DE_ENTRADA_SEM_NOME'
  }]);
  assert.equal(resultado.aprovado, false);
  assert.equal(resultado.totalExtraido, 400);
});

test('mantém aprovação quando não existem pendências e os totais já foram aprovados', () => {
  const validacao = {
    totalPavilhaoDeclarado: 400,
    totalExtraido: 400,
    somaTotaisCelas: 400,
    divergenciasTotais: [],
    aprovado: true
  };
  assert.equal(aplicarPendenciasNaValidacao(validacao, []).aprovado, true);
});

test('não libera aprovação se a validação dos totais já falhou', () => {
  const validacao = {
    totalPavilhaoDeclarado: 400,
    totalExtraido: 399,
    somaTotaisCelas: 400,
    divergenciasTotais: [],
    aprovado: false
  };
  assert.equal(aplicarPendenciasNaValidacao(validacao, []).aprovado, false);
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

test('separa nome, data, procedência e setor por posição horizontal', () => {
  const linhas = [
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM FICTICIA SETOR FICTICIO',
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM FICTICIA', x: 318 },
        { texto: 'SETOR FICTICIO', x: 430 }
      ]
    }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].cela, null);
  assert.equal(registros[0].dataEntrada, '18/12/2025');
  assert.equal(registros[0].procedencia, 'ORIGEM FICTICIA');
  assert.equal(registros[0].setorTrabalho, 'SETOR FICTICIO');
  assert.equal(registros[0].revisaoObrigatoria, true);
  assert.equal(Object.hasOwn(registros[0], 'rgi'), false);
});

test('separa setor de trabalho a partir do limite horizontal validado do PDF A4', () => {
  const registros = extrairRegistrosDasLinhas([{
    pagina: 1,
    texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
    itens: [
      { texto: 'NOME FICTICIO', x: 30 },
      { texto: '18/12/2025', x: 255 },
      { texto: 'ORIGEM', x: 318 },
      { texto: 'SETOR', x: 428 }
    ]
  }], 595.5);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].procedencia, 'ORIGEM');
  assert.equal(registros[0].setorTrabalho, 'SETOR');
});

test('mantém cela corrente e anexa continuação de setor em linha seguinte', () => {
  const linhas = [
    { texto: 'CELA 007', itens: [{ texto: 'CELA 007', x: 30 }] },
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
      pagina: 4,
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM', x: 318 },
        { texto: 'SETOR', x: 430 }
      ]
    },
    { texto: 'CONTINUAÇÃO DO SETOR', itens: [{ texto: 'CONTINUAÇÃO DO SETOR', x: 430 }] },
    { texto: 'TOTAL CELA....: 1', itens: [{ texto: 'TOTAL CELA....: 1', x: 30 }] }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].cela, '007');
  assert.equal(registros[0].pagina, 4);
  assert.equal(registros[0].setorTrabalho, 'SETOR CONTINUAÇÃO DO SETOR');
});


test('preserva registro cuja procedência e setor continuam na página seguinte', () => {
  const linhas = [
    {
      pagina: 1,
      texto: 'NOME FICTICIO 18/12/2025',
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 }
      ]
    },
    {
      pagina: 2,
      texto: 'ORIGEM CONTINUADA SETOR CONTINUADO',
      itens: [
        { texto: 'ORIGEM CONTINUADA', x: 318 },
        { texto: 'SETOR CONTINUADO', x: 430 }
      ]
    },
    {
      pagina: 2,
      texto: 'OUTRO NOME 19/12/2025 ORIGEM B SETOR B',
      itens: [
        { texto: 'OUTRO NOME', x: 30 },
        { texto: '19/12/2025', x: 255 },
        { texto: 'ORIGEM B', x: 318 },
        { texto: 'SETOR B', x: 430 }
      ]
    }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595, '023');
  assert.equal(registros.length, 2);
  assert.equal(registros[0].pagina, 1);
  assert.equal(registros[0].procedencia, 'ORIGEM CONTINUADA');
  assert.equal(registros[0].setorTrabalho, 'SETOR CONTINUADO');
  assert.equal(registros[1].pagina, 2);
});

test('continua usando a cela anterior quando o interno aparece no início da página seguinte', () => {
  const linhas = [{
    texto: 'INTERNO FICTICIO 18/12/2025 ORIGEM SETOR',
    itens: [
      { texto: 'INTERNO FICTICIO', x: 30 },
      { texto: '18/12/2025', x: 255 },
      { texto: 'ORIGEM', x: 318 },
      { texto: 'SETOR', x: 430 }
    ]
  }];
  const registros = extrairRegistrosDasLinhas(linhas, 595, '023');
  assert.equal(registros.length, 1);
  assert.equal(registros[0].cela, '023');
});

test('sinaliza nomes repetidos na mesma cela sem mesclar nem excluir registros', () => {
  const registros = [
    { nome: 'João da Silva', cela: '007', pagina: 1 },
    { nome: 'JOAO DA SILVA', cela: '007', pagina: 3 },
    { nome: 'João da Silva', cela: '008', pagina: 4 },
    { nome: 'Maria de Souza', cela: '007', pagina: 4 }
  ];
  const duplicidades = identificarRegistrosDuplicados(registros);
  assert.deepEqual(duplicidades, [{
    indices: [0, 1],
    paginas: [1, 3],
    motivo: 'POSSIVEL_DUPLICIDADE_NOME_E_CELA'
  }]);
  assert.equal(registros.length, 4);
  assert.equal(registros[0].nome, 'João da Silva');
  assert.equal(registros[1].nome, 'JOAO DA SILVA');
  assert.equal(identificarRegistrosDuplicados([
    { nome: 'Nome Repetido', cela: '009', pagina: 1 },
    { nome: 'NOME REPETIDO', cela: '009', pagina: 2 },
    { nome: 'Nome Repetido', cela: '009', pagina: 3 }
  ])[0].indices.length, 3);
});

test('aceita páginas com dimensões e rotação uniformes', () => {
  assert.deepEqual(identificarPaginasComDimensoesDivergentes([
    { numero: 1, larguraPagina: 595.5, alturaPagina: 842, rotacao: 0 },
    { numero: 2, larguraPagina: 595.2, alturaPagina: 842.4, rotacao: 0 }
  ]), []);
});

test('sinaliza páginas com dimensões ou rotação divergentes', () => {
  assert.deepEqual(identificarPaginasComDimensoesDivergentes([
    { numero: 1, larguraPagina: 595.5, alturaPagina: 842, rotacao: 0 },
    { numero: 2, larguraPagina: 842, alturaPagina: 595.5, rotacao: 90 },
    { numero: 3, larguraPagina: 595.5, alturaPagina: 842, rotacao: 0 }
  ]), [{
    pagina: 2,
    motivo: 'DIMENSOES_OU_ROTACAO_DIVERGENTES'
  }]);
});

test('informa página inválida e outras páginas divergentes no mesmo PDF', () => {
  assert.deepEqual(identificarPaginasComDimensoesDivergentes([
    { numero: 1, larguraPagina: 595.5, alturaPagina: 842, rotacao: 0 },
    { numero: 2, larguraPagina: 0, alturaPagina: 842, rotacao: 0 },
    { numero: 3, larguraPagina: 842, alturaPagina: 595.5, rotacao: 90 }
  ]), [
    { pagina: 2, motivo: 'DIMENSOES_PAGINA_INVALIDAS' },
    { pagina: 3, motivo: 'DIMENSOES_OU_ROTACAO_DIVERGENTES' }
  ]);
});

test('sinaliza página com dimensões inválidas', () => {
  assert.deepEqual(identificarPaginasComDimensoesDivergentes([
    { numero: 1, larguraPagina: 595.5, alturaPagina: 842, rotacao: 0 },
    { numero: 2, larguraPagina: 0, alturaPagina: 842, rotacao: 0 }
  ]), [{
    pagina: 2,
    motivo: 'DIMENSOES_PAGINA_INVALIDAS'
  }]);
});

test('identifica páginas com conteúdo textual idêntico e informa os números', () => {
  const hashA = 'a'.repeat(64);
  const hashB = 'b'.repeat(64);
  assert.deepEqual(identificarPaginasDuplicadas([
    { numero: 1, hashTexto: hashA },
    { numero: 2, hashTexto: hashB },
    { numero: 3, hashTexto: hashA }
  ]), [{
    hashTexto: hashA,
    paginas: [1, 3],
    motivo: 'POSSIVEL_PAGINA_DUPLICADA'
  }]);
});

test('confere a sequência impressa quando o PDF usa numeração de páginas', () => {
  const { identificarSequenciaPaginas } = require('./leitor-pdf');
  assert.deepEqual(identificarSequenciaPaginas([
    { numero: 1, textoExtraido: 'Conteúdo Pag. 1/3' },
    { numero: 2, textoExtraido: 'Conteúdo sem rodapé impresso' },
    { numero: 3, textoExtraido: 'Conteúdo Pag. 3/3' }
  ]), []);
  assert.deepEqual(identificarSequenciaPaginas([
    { numero: 1, textoExtraido: 'Conteúdo Pag. 1/3' },
    { numero: 2, textoExtraido: 'Conteúdo sem rodapé' },
    { numero: 3, textoExtraido: 'Conteúdo Pag. 4/3' }
  ]), [
    { pagina: 3, motivo: 'SEQUENCIA_PAGINAS_INCONSISTENTE' }
  ]);
});

test('não exige numeração impressa quando o documento não a utiliza', () => {
  const { identificarSequenciaPaginas } = require('./leitor-pdf');
  assert.deepEqual(identificarSequenciaPaginas([
    { numero: 1, textoExtraido: 'Conteúdo da primeira página' },
    { numero: 2, textoExtraido: 'Conteúdo da segunda página' }
  ]), []);
});

test('página sem texto na área útil gera pendência de revisão', () => {
  const { identificarPaginasSemTextoUtil } = require('./leitor-pdf');
  const pendencias = identificarPaginasSemTextoUtil([
    { numero: 1, textoCorpo: 'Conteúdo da página' },
    { numero: 2, textoCorpo: '   ' }
  ]);
  assert.deepEqual(pendencias, [{ pagina: 2, motivo: 'PAGINA_SEM_TEXTO_UTIL' }]);
  assert.equal(aplicarPendenciasNaValidacao({ aprovado: true }, pendencias).aprovado, false);
});

test('ignora hash ausente ou inválido na conferência de páginas duplicadas', () => {
  assert.deepEqual(identificarPaginasDuplicadas([
    { numero: 1, hashTexto: '' },
    { numero: 2, hashTexto: 'nao-e-hash' },
    { numero: 3 }
  ]), []);
});

test('página repetida gera pendência e bloqueia aprovação', () => {
  const repetidas = identificarPaginasDuplicadas([
    { numero: 2, hashTexto: 'c'.repeat(64) },
    { numero: 8, hashTexto: 'c'.repeat(64) }
  ]);
  assert.equal(repetidas.length, 1);
  assert.equal(aplicarPendenciasNaValidacao({ aprovado: true }, repetidas).aprovado, false);
});

test('contabiliza campos complementares vazios sem inventar dados nem bloquear a importação', () => {
  const registros = [
    { nome: 'Nome fictício 1', procedencia: '', setorTrabalho: 'Setor A' },
    { nome: 'Nome fictício 2', procedencia: 'Origem B', setorTrabalho: '' }
  ];
  const semProcedencia = registros.filter((registro) => !String(registro.procedencia || '').trim()).length;
  const semSetor = registros.filter((registro) => !String(registro.setorTrabalho || '').trim()).length;
  assert.equal(semProcedencia, 1);
  assert.equal(semSetor, 1);
  assert.equal(registros[0].procedencia, '');
  assert.equal(registros[1].setorTrabalho, '');
});

test('não tenta concluir duplicidade quando a cela não foi identificada', () => {
  assert.deepEqual(identificarRegistrosDuplicados([
    { nome: 'Nome Fictício', cela: null, pagina: 1 },
    { nome: 'Nome Fictício', cela: null, pagina: 2 }
  ]), []);
});

test('valida datas reais do calendário e respeita anos bissextos', () => {
  const { extrairDataBr } = require('./leitor-pdf');
  assert.deepEqual(extrairDataBr('29/02/2024'), { texto: '29/02/2024', valida: true });
  assert.deepEqual(extrairDataBr('29/02/2025'), { texto: '29/02/2025', valida: false });
  assert.deepEqual(extrairDataBr('31/04/2026'), { texto: '31/04/2026', valida: false });
  assert.deepEqual(extrairDataBr('15/13/2026'), { texto: '15/13/2026', valida: false });
});

test('data de entrada impossível gera pendência e bloqueia aprovação', () => {
  const linhas = [{
    pagina: 5,
    texto: 'NOME FICTICIO 31/02/2026 ORIGEM SETOR',
    itens: [
      { texto: 'NOME FICTICIO', x: 30 },
      { texto: '31/02/2026', x: 255 },
      { texto: 'ORIGEM', x: 318 },
      { texto: 'SETOR', x: 430 }
    ]
  }];
  const pendencias = identificarLinhasComDataSemNome(linhas, 595);
  assert.deepEqual(pendencias, [{ pagina: 5, motivo: 'DATA_ENTRADA_INVALIDA' }]);
  const validacao = aplicarPendenciasNaValidacao({ aprovado: true }, pendencias);
  assert.equal(validacao.aprovado, false);
  assert.equal(extrairRegistrosDasLinhas(linhas, 595).length, 0);
});

test('sinaliza duas datas na coluna de entrada como ambiguidade', () => {
  const linhas = [{
    pagina: 7,
    texto: 'NOME FICTICIO 18/12/2025 19/12/2025 ORIGEM SETOR',
    itens: [
      { texto: 'NOME FICTICIO', x: 30 },
      { texto: '18/12/2025', x: 255 },
      { texto: '19/12/2025', x: 280 },
      { texto: 'ORIGEM', x: 318 },
      { texto: 'SETOR', x: 430 }
    ]
  }];
  assert.deepEqual(identificarLinhasComDataSemNome(linhas, 595), [{
    pagina: 7,
    motivo: 'MULTIPLAS_DATAS_ENTRADA_NA_LINHA'
  }]);
  assert.equal(extrairRegistrosDasLinhas(linhas, 595).length, 0);
});

test('detecta duas datas agrupadas no mesmo trecho de texto do PDF', () => {
  const linhas = [{
    pagina: 8,
    texto: 'NOME FICTICIO 18/12/2025 19/12/2025 ORIGEM SETOR',
    itens: [
      { texto: 'NOME FICTICIO', x: 30 },
      { texto: '18/12/2025 19/12/2025', x: 255 },
      { texto: 'ORIGEM', x: 318 },
      { texto: 'SETOR', x: 430 }
    ]
  }];
  assert.deepEqual(identificarLinhasComDataSemNome(linhas, 595), [{
    pagina: 8,
    motivo: 'MULTIPLAS_DATAS_ENTRADA_NA_LINHA'
  }]);
  assert.equal(extrairRegistrosDasLinhas(linhas, 595).length, 0);
});

test('sinaliza linha com data de entrada mas sem nome', () => {
  const linhas = [{
    pagina: 3,
    texto: '18/12/2025 ORIGEM SETOR',
    itens: [
      { texto: '18/12/2025', x: 255 },
      { texto: 'ORIGEM', x: 318 },
      { texto: 'SETOR', x: 430 }
    ]
  }];
  assert.deepEqual(identificarLinhasComDataSemNome(linhas, 595), [{
    pagina: 3,
    motivo: 'DATA_DE_ENTRADA_SEM_NOME'
  }]);
});

test('não sinaliza cabeçalho nem data em coluna fora da data de entrada', () => {
  const linhas = [
    {
      pagina: 1,
      texto: 'DT ENTRADA 18/12/2025',
      itens: [{ texto: '18/12/2025', x: 255 }]
    },
    {
      pagina: 1,
      texto: 'RODAPÉ 18/12/2025',
      y: 35,
      itens: [{ texto: '18/12/2025', x: 255 }]
    },
    {
      pagina: 1,
      texto: 'TEXTO 18/12/2025',
      itens: [{ texto: '18/12/2025', x: 490 }]
    }
  ];
  assert.deepEqual(identificarLinhasComDataSemNome(linhas, 595), []);
});

test('não interpreta data de rodapé ou de outra coluna como data de entrada', () => {
  const linhas = [
    {
      texto: 'REGISTRO FICTICIO 28/11/2026',
      itens: [
        { texto: 'REGISTRO FICTICIO', x: 30 },
        { texto: '28/11/2026', x: 490 }
      ]
    }
  ];
  assert.deepEqual(extrairRegistrosDasLinhas(linhas, 595), []);
});

test('ignora cabeçalho e rodapé ao montar continuação de registro', () => {
  const linhas = [
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM', x: 318 },
        { texto: 'SETOR', x: 430 }
      ]
    },
    { texto: 'CONFERE PAVILHÃO A', y: 808, itens: [{ texto: 'CONFERE PAVILHÃO A', x: 230 }] },
    { texto: '28/11/2026 Pag. 2/11', y: 37, itens: [{ texto: '28/11/2026 Pag. 2/11', x: 327 }] }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].nome, 'NOME FICTICIO');
  assert.equal(registros[0].pagina, null);
});

test('não anexa o total geral do pavilhão ao último registro', () => {
  const linhas = [
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM', x: 318 },
        { texto: 'SETOR', x: 430 }
      ]
    },
    { texto: 'TOTAL PAVILHÃO: 400', itens: [{ texto: 'TOTAL PAVILHÃO: 400', x: 300 }] }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].setorTrabalho, 'SETOR');
});

test('usa as posições dos itens ao reconhecer o cabeçalho especial da primeira cela', () => {
  const linhas = [
    {
      texto: 'CELA SOLARIO 001 UNICO',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: 'SOLARIO', x: 34 },
        { texto: '001', x: 66 },
        { texto: 'UNICO', x: 82 }
      ]
    },
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM', x: 318 },
        { texto: 'SETOR', x: 430 }
      ]
    }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].cela, '001');
});

test('não associa registro à cela anterior após cabeçalho ambíguo', () => {
  const linhas = [
    {
      texto: 'CELA 014',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: '014', x: 66 }
      ]
    },
    {
      texto: 'CELA 014 015',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: '014', x: 66 },
        { texto: '015', x: 90 }
      ]
    },
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
      pagina: 2,
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM', x: 318 },
        { texto: 'SETOR', x: 430 }
      ]
    }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].cela, null);
});

test('limpa a cela atual após cabeçalho inválido antes de associar subtotal', () => {
  const resultado = identificarEstruturaDaPagina([
    {
      texto: 'CELA 014',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: '014', x: 66 }
      ]
    },
    {
      texto: 'CELA 014 015',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: '014', x: 66 },
        { texto: '015', x: 90 }
      ]
    },
    { texto: 'TOTAL CELA: 8', pagina: 3 }
  ]);
  assert.equal(resultado.totais[0].cela, null);
  assert.equal(resultado.pendenciasEstrutura[0].motivo, 'CABECALHO_CELA_AMBIGUO_OU_INVALIDO');
});

test('não transforma número de página em cela durante a extração dos registros', () => {
  const linhas = [
    {
      texto: 'CELA 2',
      itens: [
        { texto: 'CELA', x: 31 },
        { texto: '2', x: 513 }
      ]
    },
    {
      texto: 'NOME FICTICIO 18/12/2025 ORIGEM SETOR',
      itens: [
        { texto: 'NOME FICTICIO', x: 30 },
        { texto: '18/12/2025', x: 255 },
        { texto: 'ORIGEM', x: 318 },
        { texto: 'SETOR', x: 430 }
      ]
    }
  ];
  const registros = extrairRegistrosDasLinhas(linhas, 595);
  assert.equal(registros.length, 1);
  assert.equal(registros[0].cela, null);
});

test('não confunde número de página com número da cela', () => {
  const resultado = identificarEstruturaDaPagina([{
    texto: 'CELA 2',
    itens: [
      { texto: 'CELA', x: 31 },
      { texto: '2', x: 513 }
    ]
  }]);
  assert.deepEqual(resultado.celas, []);
  assert.equal(resultado.ultimaCela, null);
});


test('normaliza rotações equivalentes no intervalo de 0 a 359 graus', () => {
  assert.equal(normalizarRotacaoPagina(0), 0);
  assert.equal(normalizarRotacaoPagina(360), 0);
  assert.equal(normalizarRotacaoPagina(450), 90);
  assert.equal(normalizarRotacaoPagina(-270), 90);
});

test('não sinaliza páginas com rotações equivalentes após normalização', () => {
  const paginas = [
    { numero: 1, larguraPagina: 595, alturaPagina: 842, rotacao: 0 },
    { numero: 2, larguraPagina: 595, alturaPagina: 842, rotacao: 360 }
  ];
  assert.deepEqual(identificarPaginasComDimensoesDivergentes(paginas), []);
});

test('continua sinalizando páginas com rotações realmente diferentes', () => {
  const paginas = [
    { numero: 1, larguraPagina: 595, alturaPagina: 842, rotacao: 0 },
    { numero: 2, larguraPagina: 595, alturaPagina: 842, rotacao: 90 }
  ];
  assert.deepEqual(identificarPaginasComDimensoesDivergentes(paginas), [{
    pagina: 2,
    motivo: 'DIMENSOES_OU_ROTACAO_DIVERGENTES'
  }]);
});
