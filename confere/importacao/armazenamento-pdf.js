'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const { randomBytes } = require('node:crypto');
const path = require('node:path');

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const PDF_MAGIC = Buffer.from('%PDF-');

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
          throw new ArmazenamentoPdfError('ARQUIVO_NAO_ENCONTRADO', 'PDF temporário não encontrado.', 404);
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

function criarArmazenamentoPdf() {
  const backend = String(process.env.CONFERE_PDF_STORAGE || '').trim().toLowerCase();
  if (!backend) return null;
  if (backend === 'local') {
    return criarArmazenamentoLocalPrivado({ diretorio: process.env.CONFERE_PDF_STORAGE_DIR });
  }
  if (backend === 's3') {
    throw new ArmazenamentoPdfError(
      'ADAPTADOR_S3_NAO_CONFIGURADO',
      'O adaptador S3 ainda exige definição de endpoint, bucket, criptografia e retenção.',
      503
    );
  }
  throw new ArmazenamentoPdfError('BACKEND_INVALIDO', 'Backend de armazenamento PDF não reconhecido.', 503);
}

module.exports = {
  MAX_PDF_BYTES,
  ArmazenamentoPdfError,
  validarBufferPdf,
  criarArmazenamentoLocalPrivado,
  criarArmazenamentoPdf
};
