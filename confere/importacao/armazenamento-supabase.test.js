'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarArmazenamentoSupabase } = require('./armazenamento-supabase');

function criarClienteFake(pdf) {
  const chamadas = [];
  const cliente = {
    auth: {
      async signInWithPassword(args) {
        chamadas.push({ tipo: 'auth', args });
        return { data: { session: { access_token: 'jwt-de-teste' } }, error: null };
      }
    },
    storage: {
      from(bucket) {
        return {
          async upload(path, buffer, options) {
            chamadas.push({ tipo: 'upload', bucket, path, buffer, options });
            return { data: { path }, error: null };
          },
          async download(path) {
            chamadas.push({ tipo: 'download', bucket, path });
            return { data: new Blob([pdf], { type: 'application/pdf' }), error: null };
          },
          async remove(paths) {
            chamadas.push({ tipo: 'remove', bucket, paths });
            return { data: paths, error: null };
          }
        };
      }
    }
  };
  return { cliente, chamadas };
}

test('Supabase autentica identidade técnica e limita operações ao bucket/prefixo', async () => {
  const pdf = Buffer.from('%PDF-1.7\nconteudo sintetico');
  const { cliente, chamadas } = criarClienteFake(pdf);
  const storage = criarArmazenamentoSupabase({
    url: 'https://projeto-exemplo.supabase.co',
    chavePublicavel: 'sb_publishable_teste',
    email: 'confere-storage@example.invalid',
    senha: 'senha-de-teste-nao-real',
    bucket: 'confere-pdfs-testes',
    prefixo: 'confere-pdfs',
    client: cliente
  });

  const salvo = await storage.salvar({ chave: 'lote_123', buffer: pdf });
  assert.equal(salvo.tamanhoBytes, pdf.length);
  assert.equal(chamadas.filter(c => c.tipo === 'auth').length, 1);
  assert.equal(chamadas[1].bucket, 'confere-pdfs-testes');
  assert.equal(chamadas[1].path, 'confere-pdfs/lote_123.pdf');
  assert.equal(chamadas[1].options.contentType, 'application/pdf');
  assert.equal(chamadas[1].options.upsert, false);

  const lido = await storage.ler('lote_123');
  assert.deepEqual(lido.buffer, pdf);
  await storage.remover('lote_123');
  assert.deepEqual(chamadas.at(-1).paths, ['confere-pdfs/lote_123.pdf']);
});

test('Supabase rejeita URL sem TLS, configuração ausente e prefixo inseguro', () => {
  const base = {
    url: 'https://projeto-exemplo.supabase.co',
    chavePublicavel: 'sb_publishable_teste',
    email: 'confere-storage@example.invalid',
    senha: 'senha-de-teste-nao-real',
    client: {}
  };
  assert.throws(() => criarArmazenamentoSupabase({ ...base, url: 'http://projeto-exemplo.supabase.co' }),
    e => e.codigo === 'SUPABASE_TLS_OBRIGATORIO');
  assert.throws(() => criarArmazenamentoSupabase({ ...base, prefixo: 'confere/../publico' }),
    e => e.codigo === 'SUPABASE_PREFIXO_INVALIDO');
  assert.throws(() => criarArmazenamentoSupabase({ ...base, chavePublicavel: '' }),
    e => e.codigo === 'SUPABASE_CONFIGURACAO_INCOMPLETA');
});

test('Supabase mapeia arquivo ausente sem revelar detalhes internos', async () => {
  const { cliente } = criarClienteFake(Buffer.from('%PDF-1.7'));
  cliente.storage.from = () => ({
    async download() {
      return { data: null, error: { statusCode: 404, message: 'Object not found' } };
    }
  });
  const storage = criarArmazenamentoSupabase({
    url: 'https://projeto-exemplo.supabase.co',
    chavePublicavel: 'sb_publishable_teste',
    email: 'confere-storage@example.invalid',
    senha: 'senha-de-teste-nao-real',
    client: cliente
  });
  await assert.rejects(storage.ler('lote_404'), e => e.codigo === 'ARQUIVO_NAO_ENCONTRADO' && e.statusHttp === 404);
});
