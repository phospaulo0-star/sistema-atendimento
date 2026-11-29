'use strict';

const crypto = require('node:crypto');

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PDF_PAGES = 300;

function agruparItensEmLinhas(itens, toleranciaY = 2.5) {
  const ordenados = (itens || [])
    .filter((item) => typeof item.str === 'string' && item.str.trim())
    .map((item) => ({
      texto: item.str.trim(),
      x: Number(item.transform?.[4] || 0),
      y: Number(item.transform?.[5] || 0)
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const linhas = [];
  for (const item of ordenados) {
    let linha = linhas.find((candidata) => Math.abs(candidata.y - item.y) <= toleranciaY);
    if (!linha) {
      linha = { y: item.y, itens: [] };
      linhas.push(linha);
    }
    linha.itens.push(item);
  }

  return linhas
    .sort((a, b) => b.y - a.y)
    .map((linha) => ({
      y: linha.y,
      itens: linha.itens.sort((a, b) => a.x - b.x).map(({ texto, x }) => ({ texto, x })),
      texto: linha.itens.sort((a, b) => a.x - b.x).map((item) => item.texto).join(' ').replace(/\s+/g, ' ').trim()
    }));
}

function extrairNumeroCela(texto, itens = []) {
  const valor = String(texto || '');
  if (/TOTAL\s+CELA/i.test(valor)) return null;

  if (itens.length) {
    const itemCela = itens.find((item) =>
      item.x < 60 && /^CELA(?:\s*0*\d{1,3})?$/i.test(String(item.texto || '').trim())
    );
    if (!itemCela) return null;
    const celaNoMesmoItem = String(itemCela.texto || '').trim().match(/^CELA\s*0*(\d{1,3})$/i);
    if (celaNoMesmoItem) {
      const numero = Number(celaNoMesmoItem[1]);
      return numero > 0 ? numero : Number.NaN;
    }
    const candidatos = itens.filter((item) =>
      item.x >= 55 && item.x <= 120 && /^\d{1,3}$/.test(String(item.texto || '').trim())
    );
    const numeros = [...new Set(candidatos.map((item) => Number(item.texto)))];
    if (numeros.length !== 1 || numeros[0] < 1) return Number.NaN;
    return numeros[0];
  }

  const match = valor.match(/\bCELA\b.*?\b0*(\d{1,3})\b/i);
  if (!match) return null;
  const numero = Number(match[1]);
  return numero > 0 ? numero : Number.NaN;
}

function identificarEstruturaDaPagina(linhas, celaInicial = null) {
  const celas = [];
  const totais = [];
  const pendenciasEstrutura = [];
  let celaAtual = celaInicial;
  for (const linha of linhas) {
    const texto = linha.texto || '';
    const numeroCela = extrairNumeroCela(texto, linha.itens);
    if (Number.isNaN(numeroCela)) {
      celaAtual = null;
      pendenciasEstrutura.push({
        pagina: Number.isInteger(linha.pagina) ? linha.pagina : null,
        motivo: 'CABECALHO_CELA_AMBIGUO_OU_INVALIDO'
      });
    } else if (numeroCela !== null) {
      celaAtual = numeroCela;
      celas.push(celaAtual);
    }
    const matchTotal = texto.match(/TOTAL\s+CELA\s*\.*\s*:?\s*(\d+)/i);
    if (matchTotal) {
      totais.push({ cela: celaAtual, quantidade: Number(matchTotal[1]) });
    }
  }
  return {
    celas,
    totais,
    ultimaCela: celaAtual,
    ...(pendenciasEstrutura.length ? { pendenciasEstrutura } : {})
  };
}


function limparCampo(valor) {
  return String(valor || '').replace(/\s+/g, ' ').trim();
}

function extrairDataBr(texto) {
  const match = String(texto || '').match(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/);
  if (!match) return null;
  const dia = Number(match[1]);
  const mes = Number(match[2]);
  const ano = Number(match[3]);
  const data = new Date(0);
  data.setUTCHours(0, 0, 0, 0);
  data.setUTCFullYear(ano, mes - 1, dia);
  const valida = ano >= 1 && data.getUTCFullYear() === ano &&
    data.getUTCMonth() === mes - 1 && data.getUTCDate() === dia;
  return { texto: match[0], valida };
}

function identificarLinhasComDataSemNome(linhas, larguraPagina = 595) {
  const limites = {
    nome: larguraPagina * 0.42,
    data: larguraPagina * 0.53
  };
  const pendencias = [];

  for (const linha of linhas || []) {
    const texto = limparCampo(linha.texto);
    if (!texto ||
        (Number.isFinite(linha.y) && (linha.y < 60 || linha.y > 780)) ||
        /CONFERE|PAVILH[ÃA]O\s+[A-Z]|INTERNO\(A\)|DT\s*ENTRADA|PROCED[ÊE]NCIA|SETOR\s+TRABALHO|\bPAG\.\s*\d+/i.test(texto) ||
        /TOTAL\s+CELA|TOTAL\s+PAVILH[ÃA]O/i.test(texto)) continue;

    const itens = (linha.itens || []).slice().sort((a, b) => a.x - b.x);
    const ocorrenciasData = itens
      .filter((item) => item.x >= limites.nome && item.x < limites.data)
      .flatMap((item) => [...String(item.texto || '').matchAll(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g)]
        .map((match) => ({ item, texto: match[0] })));
    if (ocorrenciasData.length === 0) continue;
    if (ocorrenciasData.length > 1) {
      pendencias.push({
        pagina: Number.isInteger(linha.pagina) ? linha.pagina : null,
        motivo: 'MULTIPLAS_DATAS_ENTRADA_NA_LINHA'
      });
      continue;
    }
    const { item: dataItem, texto: textoData } = ocorrenciasData[0];
    const data = extrairDataBr(textoData);
    const nome = limparCampo(itens
      .filter((item) => item.x < limites.nome && item !== dataItem)
      .map((item) => item.texto).join(' '));
    if (!data?.valida) {
      pendencias.push({
        pagina: Number.isInteger(linha.pagina) ? linha.pagina : null,
        motivo: 'DATA_ENTRADA_INVALIDA'
      });
    } else if (!nome) {
      pendencias.push({
        pagina: Number.isInteger(linha.pagina) ? linha.pagina : null,
        motivo: 'DATA_DE_ENTRADA_SEM_NOME'
      });
    }
  }
  return pendencias;
}

function extrairRegistrosDasLinhas(linhas, larguraPagina = 595, celaInicial = null) {
  const registros = [];
  let celaAtual = celaInicial;
  let registroAtual = null;
  const limites = {
    nome: larguraPagina * 0.42,
    data: larguraPagina * 0.53,
    procedencia: larguraPagina * 0.7187
  };

  function finalizarRegistro() {
    if (!registroAtual) return;
    registroAtual.nome = limparCampo(registroAtual.nome);
    registroAtual.procedencia = limparCampo(registroAtual.procedencia);
    registroAtual.setorTrabalho = limparCampo(registroAtual.setorTrabalho);
    if (registroAtual.nome && registroAtual.dataEntrada) registros.push(registroAtual);
    registroAtual = null;
  }

  for (const linha of linhas || []) {
    const texto = limparCampo(linha.texto);
    if (!texto) continue;

    // Cabeçalhos, rodapés e títulos repetidos não podem contaminar o registro anterior.
    if ((Number.isFinite(linha.y) && (linha.y < 60 || linha.y > 780)) ||
        /CONFERE|PAVILH[ÃA]O\s+[A-Z]|INTERNO\(A\)|DT\s*ENTRADA|PROCED[ÊE]NCIA|SETOR\s+TRABALHO|\bPAG\.\s*\d+/i.test(texto)) {
      continue;
    }

    const numeroCela = extrairNumeroCela(texto, linha.itens);
    if (Number.isNaN(numeroCela)) {
      finalizarRegistro();
      celaAtual = null;
      continue;
    }
    if (numeroCela !== null) {
      finalizarRegistro();
      celaAtual = String(numeroCela).padStart(3, '0');
      continue;
    }

    if (/TOTAL\s+CELA/i.test(texto) || /TOTAL\s+PAVILH[ÃA]O/i.test(texto) || /Interno\(a\)|Dt Entrada|Procedência|Setor Trabalho/i.test(texto)) {
      finalizarRegistro();
      continue;
    }

    const itens = (linha.itens || []).slice().sort((a, b) => a.x - b.x);
    const ocorrenciasData = itens
      .filter((item) => item.x >= limites.nome && item.x < limites.data)
      .flatMap((item) => [...String(item.texto || '').matchAll(/\b\d{1,2}\/\d{1,2}\/\d{4}\b/g)]
        .map((match) => ({ item, texto: match[0] })));
    if (ocorrenciasData.length > 1) {
      finalizarRegistro();
      continue;
    }
    const dataItem = ocorrenciasData.find((ocorrencia) => extrairDataBr(ocorrencia.texto)?.valida)?.item;
    const dataInvalida = ocorrenciasData.find((ocorrencia) => !extrairDataBr(ocorrencia.texto)?.valida);
    if (dataInvalida) {
      finalizarRegistro();
      continue;
    }
    if (dataItem) {
      finalizarRegistro();
      const dataEntrada = extrairDataBr(ocorrenciasData[0].texto).texto;
      const nome = itens.filter((item) => item.x < limites.nome && item !== dataItem).map((item) => item.texto).join(' ');
      const procedencia = itens.filter((item) => item.x >= limites.data && item.x < limites.procedencia && item !== dataItem).map((item) => item.texto).join(' ');
      const setorTrabalho = itens.filter((item) => item.x >= limites.procedencia).map((item) => item.texto).join(' ');
      registroAtual = {
        cela: celaAtual,
        nome,
        dataEntrada,
        procedencia,
        setorTrabalho,
        pagina: Number.isInteger(linha.pagina) ? linha.pagina : null,
        revisaoObrigatoria: true
      };
      continue;
    }

    if (registroAtual) {
      const nomeContinua = itens.filter((item) => item.x < limites.nome).map((item) => item.texto).join(' ');
      const procedenciaContinua = itens.filter((item) => item.x >= limites.data && item.x < limites.procedencia).map((item) => item.texto).join(' ');
      const setorContinua = itens.filter((item) => item.x >= limites.procedencia).map((item) => item.texto).join(' ');
      if (nomeContinua) registroAtual.nome += ' ' + nomeContinua;
      if (procedenciaContinua) registroAtual.procedencia += ' ' + procedenciaContinua;
      if (setorContinua) registroAtual.setorTrabalho += ' ' + setorContinua;
    }
  }

  finalizarRegistro();
  return registros.map((registro) => ({
    ...registro,
    nome: limparCampo(registro.nome),
    procedencia: limparCampo(registro.procedencia),
    setorTrabalho: limparCampo(registro.setorTrabalho)
  }));
}

function validarTotaisPorCela(totais, registros, celasIdentificadas = []) {
  const quantidadePorCela = new Map();
  const totaisDeclaradosPorCela = new Map();
  const totaisSemCela = [];
  const celasInvalidas = [];

  function normalizarCela(valor) {
    if (typeof valor === 'number') {
      return Number.isInteger(valor) && valor >= 1 && valor <= 999
        ? String(valor).padStart(3, '0') : null;
    }
    const texto = limparCampo(valor);
    if (!/^\d{1,3}$/.test(texto)) return null;
    const numero = Number(texto);
    return numero >= 1 && numero <= 999 ? String(numero).padStart(3, '0') : null;
  }

  for (const total of totais || []) {
    const cela = normalizarCela(total?.cela);
    const valorQuantidade = total?.quantidade;
    const quantidade = typeof valorQuantidade === 'number'
      ? valorQuantidade
      : typeof valorQuantidade === 'string' && valorQuantidade.trim() !== ''
        ? Number(valorQuantidade) : Number.NaN;
    if (!cela || !Number.isInteger(quantidade) || quantidade < 0) {
      totaisSemCela.push(total);
      continue;
    }
    totaisDeclaradosPorCela.set(
      cela,
      (totaisDeclaradosPorCela.get(cela) || 0) + quantidade
    );
  }

  const registrosSemCela = [];
  const registrosComCelaInvalida = [];
  for (const [indice, registro] of (registros || []).entries()) {
    const valorCela = registro?.cela === null || registro?.cela === undefined
      ? '' : String(registro.cela).replace(/\s+/g, ' ').trim();
    if (!valorCela) {
      registrosSemCela.push({
        indice,
        pagina: Number.isInteger(registro?.pagina) ? registro.pagina : null,
        motivo: 'REGISTRO_SEM_CELA'
      });
      continue;
    }
    const cela = normalizarCela(valorCela);
    if (!cela) {
      registrosComCelaInvalida.push({
        indice,
        pagina: Number.isInteger(registro?.pagina) ? registro.pagina : null,
        motivo: 'REGISTRO_COM_CELA_INVALIDA'
      });
      continue;
    }
    quantidadePorCela.set(cela, (quantidadePorCela.get(cela) || 0) + 1);
  }

  for (const cela of celasIdentificadas || []) {
    if (!normalizarCela(cela)) celasInvalidas.push(cela);
  }

  const divergenciasTotais = [];
  for (const [cela, declarado] of totaisDeclaradosPorCela) {
    const extraido = quantidadePorCela.get(cela) || 0;
    if (extraido !== declarado) {
      divergenciasTotais.push({
        cela,
        declarado,
        extraido,
        motivo: 'DIVERGENCIA_TOTAL_CELA'
      });
    }
  }
  if (totaisSemCela.length || celasInvalidas.length) {
    divergenciasTotais.push({
      cela: null,
      declarado: null,
      extraido: null,
      motivo: 'TOTAL_CELA_INVALIDO_OU_SEM_IDENTIFICACAO'
    });
  }

  const celasSemTotal = new Set([
    ...(celasIdentificadas || []).map(normalizarCela).filter(Boolean),
    ...quantidadePorCela.keys()
  ]);
  for (const cela of celasSemTotal) {
    if (!totaisDeclaradosPorCela.has(cela)) {
      divergenciasTotais.push({
        cela,
        declarado: null,
        extraido: quantidadePorCela.get(cela) || 0,
        motivo: 'TOTAL_CELA_NAO_INFORMADO'
      });
    }
  }

  return {
    divergenciasTotais,
    registrosSemCela,
    registrosComCelaInvalida,
    quantidadePorCela,
    totaisDeclaradosPorCela
  };
}

function validarTotalGeralPavilhao(totalDeclarado, somaTotaisCelas, totalRegistros) {
  const pendencias = [];
  if (!Number.isInteger(totalDeclarado) || totalDeclarado < 0) {
    pendencias.push({ motivo: 'TOTAL_PAVILHAO_NAO_INFORMADO' });
  } else {
    if (somaTotaisCelas !== totalDeclarado) pendencias.push({
      motivo: 'SOMA_CELAS_DIVERGENTE_TOTAL_PAVILHAO', totalDeclarado, somaTotaisCelas
    });
    if (totalRegistros !== totalDeclarado) pendencias.push({
      motivo: 'QUANTIDADE_REGISTROS_DIVERGENTE_TOTAL_PAVILHAO', totalDeclarado, totalRegistros
    });
  }
  return { aprovado: pendencias.length === 0, pendencias };
}

function extrairTotalGeralDeclarado(linhas) {
  const declaracoes = [];
  for (const linha of linhas || []) {
    const texto = String(linha?.texto || '').replace(/\s+/g, ' ').trim();
    for (const match of texto.matchAll(/\bTOTAL\s+PAVILH[ÃA]O\s*:?\s*(\d+)\b/gi)) {
      declaracoes.push({
        valor: Number(match[1]),
        pagina: Number.isInteger(linha?.pagina) ? linha.pagina : null
      });
    }
  }
  const valoresUnicos = [...new Set(declaracoes.map((item) => item.valor))];
  const pendencias = declaracoes.length === 0
    ? [{ motivo: 'TOTAL_PAVILHAO_NAO_INFORMADO' }]
    : valoresUnicos.length > 1
      ? [{ motivo: 'DECLARACOES_TOTAL_PAVILHAO_DIVERGENTES', declaracoes }]
      : [];
  return {
    valor: valoresUnicos.length === 1 ? valoresUnicos[0] : null,
    declaracoes,
    pendencias
  };
}

function identificarRegistrosDuplicados(registros) {
  const grupos = new Map();

  for (let indice = 0; indice < (registros || []).length; indice += 1) {
    const registro = registros[indice] || {};
    const nome = limparCampo(registro.nome)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLocaleUpperCase('pt-BR')
      .replace(/[^A-Z0-9 ]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    const cela = limparCampo(registro.cela);
    if (!nome || !cela) continue;

    const chave = nome + '|' + cela;
    const indices = grupos.get(chave) || [];
    indices.push(indice);
    grupos.set(chave, indices);
  }

  return [...grupos.values()]
    .filter((indices) => indices.length > 1)
    .map((indices) => ({
      indices,
      paginas: [...new Set(indices
        .map((i) => registros[i]?.pagina)
        .filter(Number.isInteger))],
      motivo: 'POSSIVEL_DUPLICIDADE_NOME_E_CELA'
    }));
}


function identificarPaginasDuplicadas(paginas) {
  const grupos = new Map();
  for (const pagina of paginas || []) {
    const hash = String(pagina?.hashTexto || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash)) continue;
    const numeros = grupos.get(hash) || [];
    if (Number.isInteger(pagina.numero)) numeros.push(pagina.numero);
    grupos.set(hash, numeros);
  }

  return [...grupos.entries()]
    .filter(([, numeros]) => numeros.length > 1)
    .map(([hashTexto, paginas]) => ({
      hashTexto,
      paginas,
      motivo: 'POSSIVEL_PAGINA_DUPLICADA'
    }));
}

function identificarSequenciaPaginas(paginas) {
  const pendencias = [];
  for (const pagina of paginas || []) {
    const texto = String(pagina?.textoExtraido || '').replace(/\s+/g, ' ');
    const marcadores = [...texto.matchAll(/\bPAG(?:INA)?\.?\s*(\d+)\s*(?:\/|DE)\s*(\d+)\b/gi)];
    // Alguns modelos de relatório imprimem a numeração apenas em determinadas páginas.
    // A ausência isolada do rodapé não comprova falha de sequência; valide apenas marcadores legíveis.
    if (marcadores.length === 0) continue;
    if (marcadores.length !== 1) {
      pendencias.push({
        pagina: Number.isInteger(pagina?.numero) ? pagina.numero : null,
        motivo: 'NUMERACAO_PAGINA_AMBIGUA'
      });
      continue;
    }
    const numeroImpresso = Number(marcadores[0][1]);
    const totalImpresso = Number(marcadores[0][2]);
    if (numeroImpresso !== pagina.numero || totalImpresso !== (paginas || []).length) {
      pendencias.push({
        pagina: Number.isInteger(pagina?.numero) ? pagina.numero : null,
        motivo: 'SEQUENCIA_PAGINAS_INCONSISTENTE'
      });
    }
  }
  return pendencias;
}

function normalizarRotacaoPagina(rotacao) {
  const valor = Number.isFinite(rotacao) ? rotacao : 0;
  return ((valor % 360) + 360) % 360;
}

function identificarPaginasComDimensoesDivergentes(paginas, tolerancia = 1) {
  const lista = paginas || [];
  const validas = lista.filter((pagina) =>
    Number.isFinite(pagina?.larguraPagina) &&
    Number.isFinite(pagina?.alturaPagina) &&
    pagina.larguraPagina > 0 &&
    pagina.alturaPagina > 0
  );
  const pendencias = lista
    .filter((pagina) => !Number.isFinite(pagina?.larguraPagina) ||
      !Number.isFinite(pagina?.alturaPagina) ||
      pagina.larguraPagina <= 0 || pagina.alturaPagina <= 0)
    .map((pagina) => ({
      pagina: Number.isInteger(pagina?.numero) ? pagina.numero : null,
      motivo: 'DIMENSOES_PAGINA_INVALIDAS'
    }));

  if (validas.length === 0) return pendencias;

  const referencia = validas[0];
  for (const pagina of validas) {
    if (Math.abs(pagina.larguraPagina - referencia.larguraPagina) > tolerancia ||
        Math.abs(pagina.alturaPagina - referencia.alturaPagina) > tolerancia ||
        normalizarRotacaoPagina(pagina.rotacao) !== normalizarRotacaoPagina(referencia.rotacao)) {
      pendencias.push({
        pagina: Number.isInteger(pagina.numero) ? pagina.numero : null,
        motivo: 'DIMENSOES_OU_ROTACAO_DIVERGENTES'
      });
    }
  }
  return pendencias;
}

function identificarPaginasSemTextoUtil(paginas) {
  return (paginas || [])
    .filter((pagina) => !String(pagina?.textoCorpo || '').trim())
    .map((pagina) => ({
      pagina: Number.isInteger(pagina?.numero) ? pagina.numero : null,
      motivo: 'PAGINA_SEM_TEXTO_UTIL'
    }));
}

function aplicarPendenciasNaValidacao(validacao, linhasPendentes = []) {
  return {
    ...validacao,
    aprovado: Boolean(validacao?.aprovado) && linhasPendentes.length === 0
  };
}

async function extrairPdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new TypeError('O arquivo PDF está vazio ou inválido.');
  }
  if (buffer.length > MAX_PDF_BYTES) {
    const erro = new Error('O PDF ultrapassa o limite de 25 MB.');
    erro.codigo = 'PDF_MUITO_GRANDE';
    throw erro;
  }
  if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    const erro = new Error('O arquivo enviado não possui assinatura de PDF válida.');
    erro.codigo = 'ARQUIVO_NAO_PDF';
    throw erro;
  }

  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const documento = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    isEvalSupported: false
  }).promise;

  if (!Number.isInteger(documento.numPages) || documento.numPages < 1 || documento.numPages > MAX_PDF_PAGES) {
    await documento.destroy();
    const erro = new Error('O PDF deve conter entre 1 e 300 páginas.');
    erro.codigo = 'QUANTIDADE_PAGINAS_INVALIDA';
    throw erro;
  }

  const paginas = [];
  let ultimaCela = null;
  try {
    for (let numero = 1; numero <= documento.numPages; numero += 1) {
      const pagina = await documento.getPage(numero);
      const conteudo = await pagina.getTextContent();
      const linhas = agruparItensEmLinhas(conteudo.items).map((linha) => ({ ...linha, pagina: numero }));
      const estrutura = identificarEstruturaDaPagina(linhas, ultimaCela);
      const larguraPagina = pagina.view[2] - pagina.view[0];
      const alturaPagina = pagina.view[3] - pagina.view[1];
      const rotacao = Number.isFinite(pagina.rotate) ? pagina.rotate : 0;
      const linhasPendentes = identificarLinhasComDataSemNome(linhas, pagina.view[2] - pagina.view[0]);
      ultimaCela = estrutura.ultimaCela;
      const texto = linhas.map((linha) => linha.texto).join('\n');
      const textoCorpo = linhas
        .filter((linha) => !Number.isFinite(linha.y) || (linha.y >= 60 && linha.y <= 780))
        .map((linha) => linha.texto).join('\n').trim();
      // O hash de duplicidade ignora cabeçalhos e rodapés, inclusive a numeração impressa da página.
      const textoCorpoParaHash = linhas
        .filter((linha) => !Number.isFinite(linha.y) || (linha.y >= 60 && linha.y <= 780))
        .map((linha) => linha.texto)
        .join('\n')
        .replace(/\bPAG\.\s*\d+\s*(?:\/|DE)\s*\d+\b/gi, '')
        .trim();
      paginas.push({
        numero,
        larguraPagina,
        alturaPagina,
        rotacao,
        quantidadeCaracteres: texto.length,
        hashTexto: crypto.createHash('sha256').update(textoCorpoParaHash, 'utf8').digest('hex'),
        textoExtraido: texto,
        textoCorpo,
        linhas,
        celasIdentificadas: estrutura.celas,
        totaisPorCela: estrutura.totais,
        pendenciasEstrutura: estrutura.pendenciasEstrutura,
        quantidadeRegistrosExtraidos: 0,
        linhasPendentes,
        possuiTexto: texto.trim().length > 0
      });
      pagina.cleanup();
    }
  } finally {
    await documento.destroy();
  }

  const paginasSemTexto = paginas.filter((pagina) => !pagina.possuiTexto).map((pagina) => pagina.numero);
  const celas = [...new Set(paginas.flatMap((pagina) => pagina.celasIdentificadas))].sort((a, b) => a - b);
  const totaisBrutos = paginas.flatMap((pagina) => pagina.totaisPorCela);
  const totaisPorCela = new Map();
  const totaisSemCela = [];
  for (const total of totaisBrutos) {
    if (total.cela === null || total.cela === undefined) {
      totaisSemCela.push(total);
      continue;
    }
    totaisPorCela.set(total.cela, (totaisPorCela.get(total.cela) || 0) + total.quantidade);
  }
  const totais = [
    ...[...totaisPorCela].map(([cela, quantidade]) => ({ cela, quantidade })),
    ...totaisSemCela
  ];
  // Processa todas as linhas em sequência para preservar registros que continuam na página seguinte.
  const larguraPagina = paginas[0]?.larguraPagina || 595;
  const registrosExtraidos = extrairRegistrosDasLinhas(paginas.flatMap((pagina) => pagina.linhas), larguraPagina);
  for (const pagina of paginas) {
    pagina.registrosExtraidos = registrosExtraidos.filter((registro) => registro.pagina === pagina.numero);
    pagina.quantidadeRegistrosExtraidos = pagina.registrosExtraidos.length;
  }
  const linhasPendentes = paginas.flatMap((pagina) => pagina.linhasPendentes);
  const registrosSemProcedencia = registrosExtraidos.filter((registro) => !limparCampo(registro.procedencia));
  const registrosSemSetorTrabalho = registrosExtraidos.filter((registro) => !limparCampo(registro.setorTrabalho));
  const pendenciasSequenciaPaginas = identificarSequenciaPaginas(paginas);
  const paginasSemTextoUtil = identificarPaginasSemTextoUtil(paginas);
  const paginasComDimensoesDivergentes = identificarPaginasComDimensoesDivergentes(paginas);
  const duplicidades = identificarRegistrosDuplicados(registrosExtraidos);
  const paginasDuplicadas = identificarPaginasDuplicadas(paginas);
  const validacaoCelas = validarTotaisPorCela(totais, registrosExtraidos, celas);
  const divergenciasTotais = validacaoCelas.divergenciasTotais;
  const registrosSemCela = validacaoCelas.registrosSemCela;
  const registrosComCelaInvalida = validacaoCelas.registrosComCelaInvalida;
  const linhasDoPdf = paginas.flatMap((pagina) =>
    pagina.linhas.map((linha) => ({ ...linha, pagina: pagina.numero }))
  );
  const extracaoTotalGeral = extrairTotalGeralDeclarado(linhasDoPdf);
  const totalPavilhaoDeclarado = extracaoTotalGeral.valor;
  const pendenciasDeRevisao = [
    ...linhasPendentes,
    ...pendenciasSequenciaPaginas,
    ...paginasSemTextoUtil,
    ...paginasComDimensoesDivergentes,
    ...duplicidades,
    ...paginasDuplicadas,
    ...registrosSemCela,
    ...registrosComCelaInvalida,
    ...paginas.flatMap((pagina) => pagina.pendenciasEstrutura || []),
    ...extracaoTotalGeral.pendencias
  ];
  const somaTotaisCelas = [...validacaoCelas.totaisDeclaradosPorCela.values()]
    .reduce((soma, quantidade) => soma + quantidade, 0);
  const validacaoTotalGeral = validarTotalGeralPavilhao(
    totalPavilhaoDeclarado,
    somaTotaisCelas,
    registrosExtraidos.length
  );
  const validacaoTotais = {
    totalPavilhaoDeclarado,
    totalExtraido: registrosExtraidos.length,
    somaTotaisCelas,
    divergenciasTotais,
    pendenciasTotalGeral: [...new Map([...extracaoTotalGeral.pendencias, ...validacaoTotalGeral.pendencias].map((item) => [item.motivo, item])).values()],
    aprovado: paginasSemTexto.length === 0 && divergenciasTotais.length === 0 &&
      registrosSemCela.length === 0 && registrosComCelaInvalida.length === 0 && validacaoTotalGeral.aprovado
  };
  return {
    nomeMotor: 'pdfjs-dist',
    versaoMotor: '4.10.38',
    quantidadePaginas: paginas.length,
    quantidadePaginasSemTexto: paginasSemTexto.length,
    paginasSemTexto,
    quantidadePaginasSemTextoUtil: paginasSemTextoUtil.length,
    paginasSemTextoUtil: paginasSemTextoUtil.map((item) => item.pagina),
    paginasComDimensoesDivergentes,
    pendenciasSequenciaPaginas,
    pendenciasEstrutura: paginas.flatMap((pagina) => pagina.pendenciasEstrutura || []),
    celasIdentificadas: celas,
    totaisDeclaradosPorCela: totais,
    divergenciasTotais,
    quantidadeRegistrosSemCela: registrosSemCela.length,
    registrosSemCela,
    quantidadeRegistrosComCelaInvalida: registrosComCelaInvalida.length,
    registrosComCelaInvalida,
    quantidadeRegistrosExtraidos: registrosExtraidos.length,
    quantidadeRegistrosSemProcedencia: registrosSemProcedencia.length,
    quantidadeRegistrosSemSetorTrabalho: registrosSemSetorTrabalho.length,
    quantidadeLinhasPendentes: linhasPendentes.length,
    linhasPendentes,
    quantidadePossiveisDuplicidades: duplicidades.length,
    possiveisDuplicidades: duplicidades,
    quantidadePaginasDuplicadas: paginasDuplicadas.length,
    paginasDuplicadas,
    validacaoTotais: aplicarPendenciasNaValidacao(validacaoTotais, pendenciasDeRevisao),
    hashArquivoSha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    paginas
  };
}

module.exports = {
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  agruparItensEmLinhas,
  identificarEstruturaDaPagina,
  validarTotaisPorCela,
  validarTotalGeralPavilhao,
  extrairTotalGeralDeclarado,
  extrairRegistrosDasLinhas,
  identificarLinhasComDataSemNome,
  identificarRegistrosDuplicados,
  identificarPaginasDuplicadas,
  identificarSequenciaPaginas,
  identificarPaginasSemTextoUtil,
  identificarPaginasComDimensoesDivergentes,
  normalizarRotacaoPagina,
  extrairDataBr,
  aplicarPendenciasNaValidacao,
  extrairPdf
};
