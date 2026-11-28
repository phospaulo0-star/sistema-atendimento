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

function identificarEstruturaDaPagina(linhas) {
  const celas = [];
  const totais = [];
  for (const linha of linhas) {
    const texto = linha.texto || '';
    const matchCela = texto.match(/\bCELA\s*0*(\d{1,3})(?:\s*UNICO)?\b/i);
    if (matchCela) celas.push(Number(matchCela[1]));
    const matchTotal = texto.match(/TOTAL\s+CELA\s*\.*\s*:?\s*(\d+)/i);
    if (matchTotal) totais.push({ celaAnterior: celas.at(-1) ?? null, quantidade: Number(matchTotal[1]) });
  }
  return { celas, totais };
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
  try {
    for (let numero = 1; numero <= documento.numPages; numero += 1) {
      const pagina = await documento.getPage(numero);
      const conteudo = await pagina.getTextContent();
      const linhas = agruparItensEmLinhas(conteudo.items);
      const estrutura = identificarEstruturaDaPagina(linhas);
      const texto = linhas.map((linha) => linha.texto).join('\n');
      paginas.push({
        numero,
        quantidadeCaracteres: texto.length,
        hashTexto: crypto.createHash('sha256').update(texto, 'utf8').digest('hex'),
        textoExtraido: texto,
        linhas,
        celasIdentificadas: estrutura.celas,
        totaisPorCela: estrutura.totais,
        possuiTexto: texto.trim().length > 0
      });
      pagina.cleanup();
    }
  } finally {
    await documento.destroy();
  }

  const paginasSemTexto = paginas.filter((pagina) => !pagina.possuiTexto).map((pagina) => pagina.numero);
  const celas = [...new Set(paginas.flatMap((pagina) => pagina.celasIdentificadas))].sort((a, b) => a - b);
  const totais = paginas.flatMap((pagina) => pagina.totaisPorCela);
  return {
    nomeMotor: 'pdfjs-dist',
    versaoMotor: '4.10.38',
    quantidadePaginas: paginas.length,
    quantidadePaginasSemTexto: paginasSemTexto.length,
    paginasSemTexto,
    celasIdentificadas: celas,
    totaisDeclaradosPorCela: totais,
    hashArquivoSha256: crypto.createHash('sha256').update(buffer).digest('hex'),
    paginas
  };
}

module.exports = {
  MAX_PDF_BYTES,
  MAX_PDF_PAGES,
  agruparItensEmLinhas,
  identificarEstruturaDaPagina,
  extrairPdf
};
