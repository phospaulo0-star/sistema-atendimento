'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const PDF_MAGIC = Buffer.from('%PDF-');
const REGIAO_S3_PADRAO = 'sa-east-1';

class ArmazenamentoPdfError extends Error {
  constructor(codigo, mensagem, statusHttp = 400) {
    super(mensagem);
    this.name = 'ArmazenamentoPdfError';
    this.codigo = codigo;
    this.statusHttp = statusHttp;
  }
}

function validarBufferPdf(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ArmazenamentoPdfError('ARQUIVO_AUSENTE', 'Envie um arquivo PDF.');
  }
  if (buffer.length > MAX_PDF_BYTES) {
    throw new ArmazenamentoPdfError('PDF_MUITO_GRANDE', 'O PDF excede o limite de 25 MB.', 413);
  }
  if (buffer.length < PDF_MAGIC.length || !buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    throw new ArmazenamentoPdfError('PDF_INVALIDO', 'O arquivo enviado não possui assinatura PDF válida.');
  }
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function validarIdentificador(valor, campo) {
  const texto = String(valor || '');
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(texto)) {
    throw new ArmazenamentoPdfError('IDENTIFICADOR_INVALIDO', `${campo} inválido.`, 400);
  }
  return texto;
}

/**
 * Backend de filesystem privado para desenvolvimento local/testes ou volume
 * explicitamente montado. Nunca usa o filesystem efêmero do Render por padrão.
 */
function criarArmazenamentoLocalPrivado({ diretorio, permitirFilesystemEfemero = false } = {}) {
  const base = String(diretorio || '').trim();
  if (!base) throw new TypeError('Diretório privado de armazenamento não configurado.');
  if (process.env.RENDER === 'true' && !permitirFilesystemEfemero && !base.startsWith('/var/data/')) {
    throw new ArmazenamentoPdfError(
      'ARMAZENAMENTO_PERSISTENTE_NAO_CONFIGURADO',
      'O upload está indisponível: configure armazenamento privado persistente antes de receber PDFs.',
      503
    );
  }

  async function resolver(chave) {
    const id = validarIdentificador(chave, 'Chave de arquivo');
    const raiz = path.resolve(base);
    const destino = path.resolve(raiz, `${id}.pdf`);
    if (!destino.startsWith(raiz + path.sep)) {
      throw new ArmazenamentoPdfError('CAMINHO_INVALIDO', 'Caminho de arquivo inválido.', 400);
    }
    return destino;
  }

  return {
    async salvar({ chave, buffer }) {
      const hash = validarBufferPdf(buffer);
      const destino = await resolver(chave);
      await fs.mkdir(base, { recursive: true, mode: 0o700 });
      await fs.chmod(base, 0o700).catch(() => {});
      const temporario = `${destino}.${crypto.randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporario, buffer, { flag: 'wx', mode: 0o600 });
        await fs.rename(temporario, destino);
      } catch (error) {
        await fs.rm(temporario, { force: true }).catch(() => {});
        throw error;
      }
      return { chave, tamanhoBytes: buffer.length, hashArquivoSha256: hash };
    },
    async ler(chave) {
      const destino = await resolver(chave);
      let buffer;
      try {
        buffer = await fs.readFile(destino);
      } catch (error) {
        if (error.code === 'ENOENT') {
          throw new ArmazenamentoPdfError('ARQUIVO_NAO_ENCONTRADO', 'PDF não encontrado no armazenamento privado.', 404);
        }
        throw error;
      }
      return { buffer, tamanhoBytes: buffer.length, hashArquivoSha256: validarBufferPdf(buffer) };
    },
    async remover(chave) {
      await fs.rm(await resolver(chave), { force: true });
    }
  };
}

function criarArmazenamentoS3({
  bucket,
  regiao = REGIAO_S3_PADRAO,
  endpoint,
  forcePathStyle = false,
  prefixo = 'confere-pdfs',
  client: clienteFornecido,
  comandos: comandosFornecidos
} = {}) {
  const nomeBucket = String(bucket || '').trim();
  const nomeRegiao = String(regiao || '').trim();
  const pasta = String(prefixo || '').trim().replace(/^\\/+|\\/+$/g, '');
  if (endpoint) {
    let url;
    try { url = new URL(String(endpoint)); } catch { throw new ArmazenamentoPdfError('S3_ENDPOINT_INVALIDO', 'Endpoint S3 inválido.', 503); }
    if (url.protocol !== 'https:') {
      throw new ArmazenamentoPdfError('S3_ENDPOINT_SEM_TLS', 'O endpoint S3 deve utilizar HTTPS.', 503);
    }
  }
  if (!nomeBucket || !/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(nomeBucket)) {
    throw new ArmazenamentoPdfError('S3_BUCKET_INVALIDO', 'Bucket S3 não configurado ou inválido.', 503);
  }
  if (nomeRegiao !== REGIAO_S3_PADRAO) {
    throw new ArmazenamentoPdfError('S3_REGIAO_NAO_PERMITIDA', 'O armazenamento de PDFs deve usar a região de São Paulo (sa-east-1).', 503);
  }
  if (!pasta || pasta.split('/').some(parte => parte === '.' || parte === '..' || !/^[a-zA-Z0-9._-]{1,80}$/.test(parte))) {
    throw new ArmazenamentoPdfError('S3_PREFIXO_INVALIDO', 'Prefixo privado do bucket inválido.', 503);
  }

  let cliente = clienteFornecido;
  let comandos = comandosFornecidos;
  if (!cliente || !comandos) {
    const sdk = require('@aws-sdk/client-s3');
    comandos = sdk;
    cliente = new sdk.S3Client({
      region: nomeRegiao,
      ...(endpoint ? { endpoint: String(endpoint).trim() } : {}),
      forcePathStyle: Boolean(forcePathStyle)
      // Credenciais vêm da cadeia padrão do SDK (IAM role ou variáveis protegidas).
      // Nenhuma chave é armazenada no código ou no banco.
    });
  }

  function resolverChave(chave) {
    const id = validarIdentificador(chave, 'Chave de arquivo');
    return `${pasta}/${id}.pdf`;
  }

  async function corpoParaBuffer(body) {
    if (Buffer.isBuffer(body)) return body;
    if (body && typeof body.transformToByteArray === 'function') {
      const bytes = Buffer.from(await body.transformToByteArray());
      if (bytes.length > MAX_PDF_BYTES) {
        throw new ArmazenamentoPdfError('PDF_MUITO_GRANDE', 'O PDF armazenado excede o limite permitido.', 413);
      }
      return bytes;
    }
    if (!body || typeof body[Symbol.asyncIterator] !== 'function') {
      throw new ArmazenamentoPdfError('S3_CORPO_INVALIDO', 'O armazenamento retornou um conteúdo inválido.', 502);
    }
    const partes = [];
    let total = 0;
    for await (const parte of body) {
      const chunk = Buffer.from(parte);
      total += chunk.length;
      if (total > MAX_PDF_BYTES) {
        throw new ArmazenamentoPdfError('PDF_MUITO_GRANDE', 'O PDF armazenado excede o limite permitido.', 413);
      }
      partes.push(chunk);
    }
    return Buffer.concat(partes, total);
  }

  return {
    async salvar({ chave, buffer }) {
      const hash = validarBufferPdf(buffer);
      const key = resolverChave(chave);
      await cliente.send(new comandos.PutObjectCommand({
        Bucket: nomeBucket,
        Key: key,
        Body: buffer,
        ContentLength: buffer.length,
        ContentType: 'application/pdf',
        ServerSideEncryption: 'AES256',
        ChecksumSHA256: crypto.createHash('sha256').update(buffer).digest('base64'),
        CacheControl: 'private, no-store'
      }));
      return { chave, tamanhoBytes: buffer.length, hashArquivoSha256: hash };
    },
    async ler(chave) {
      const key = resolverChave(chave);
      let resposta;
      try {
        resposta = await cliente.send(new comandos.GetObjectCommand({
          Bucket: nomeBucket,
          Key: key
        }));
      } catch (error) {
        if (error?.name === 'NoSuchKey' || error?.$metadata?.httpStatusCode === 404) {
          throw new ArmazenamentoPdfError('ARQUIVO_NAO_ENCONTRADO', 'PDF não encontrado no armazenamento privado.', 404);
        }
        throw error;
      }
      const buffer = await corpoParaBuffer(resposta.Body);
      const hash = validarBufferPdf(buffer);
      if (resposta.ContentLength != null && Number(resposta.ContentLength) !== buffer.length) {
        throw new ArmazenamentoPdfError('S3_TAMANHO_DIVERGENTE', 'O tamanho do PDF armazenado não confere.', 502);
      }
      return { buffer, tamanhoBytes: buffer.length, hashArquivoSha256: hash };
    },
    async remover(chave) {
      await cliente.send(new comandos.DeleteObjectCommand({
        Bucket: nomeBucket,
        Key: resolverChave(chave)
      }));
    }
  };
}

function criarArmazenamentoPdf() {
  const backend = String(process.env.CONFERE_PDF_STORAGE || '').trim().toLowerCase();
  if (!backend) return null;
  if (backend === 'local') {
    return criarArmazenamentoLocalPrivado({ diretorio: process.env.CONFERE_PDF_STORAGE_DIR });
  }
  if (backend === 'supabase') {
    const bucket = process.env.CONFERE_SUPABASE_STORAGE_BUCKET;
    if (!bucket || process.env.CONFERE_SUPABASE_STORAGE_READY !== 'true') return null;
    const { criarArmazenamentoSupabase } = require('./armazenamento-supabase');
    return criarArmazenamentoSupabase({
      url: process.env.CONFERE_SUPABASE_URL,
      chavePublicavel: process.env.CONFERE_SUPABASE_PUBLISHABLE_KEY,
      email: process.env.CONFERE_SUPABASE_STORAGE_EMAIL,
      senha: process.env.CONFERE_SUPABASE_STORAGE_PASSWORD,
      usuarioId: process.env.CONFERE_SUPABASE_STORAGE_USER_ID,
      bucket,
      prefixo: process.env.CONFERE_SUPABASE_STORAGE_PREFIX || 'confere-pdfs'
    });
  }
  if (backend === 's3') {
    const bucket = process.env.CONFERE_PDF_S3_BUCKET;
    const regiao = process.env.CONFERE_PDF_S3_REGION || REGIAO_S3_PADRAO;
    if (!bucket || !process.env.CONFERE_PDF_S3_REGION || process.env.CONFERE_PDF_S3_READY !== 'true') return null;
    return criarArmazenamentoS3({
      bucket,
      regiao,
      endpoint: process.env.CONFERE_PDF_S3_ENDPOINT || undefined,
      forcePathStyle: process.env.CONFERE_PDF_S3_FORCE_PATH_STYLE === 'true',
      prefixo: process.env.CONFERE_PDF_S3_PREFIX || 'confere-pdfs'
    });
  }
  throw new ArmazenamentoPdfError('BACKEND_INVALIDO', 'Backend de armazenamento PDF não reconhecido.', 503);
}

module.exports = {
  MAX_PDF_BYTES,
  ArmazenamentoPdfError,
  validarBufferPdf,
  criarArmazenamentoLocalPrivado,
  criarArmazenamentoS3,
  criarArmazenamentoPdf
};
