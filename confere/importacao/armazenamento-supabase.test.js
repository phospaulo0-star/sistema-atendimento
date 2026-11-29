'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { criarArmazenamentoSupabase } = require('./armazenamento-supabase');

const USUARIO_ID = '7a9696d9-5195-4375-83a9-6714b4d68fb5';

function criarClienteFake(pdf, usuarioId = USUARIO_ID) {
  const chamadas = [];
  let sessao = null;
  const cliente = {
    auth: {
      async getSession() {
        chamadas.push({ tipo: 'getSession' });
        return { data: { session: sessao }, error: null };
      },
      async signInWithPassword(args) {
        chamadas.push({ tipo: 'auth', args });
        sessao = {
          access_token: 'jwt-de-teste',
          user: { id: usuarioId }
        };
        return { data: { session: sessao }, error: null };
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
  return { cliente, chamadas, definirSessao: valor => { sessao = valor; } };
}

function configuracao(cliente) {
  return {
    url: 'https://projeto-exemplo.supabase.co',
    chavePublicavel: 'sb_publishable_teste',
    email: 'confere-storage@example.invalid',
    senha: 'senha-de-teste-nao-real',
    usuarioId: USUARIO_ID,
    bucket: 'confere-pdfs-testes',
    prefixo: 'confere-pdfs',
    client: cliente
  };
}

test('Supabase autentica identidade técnica e limita operações ao bucket/prefixo', async () => {
  const pdf = Buffer.from('%PDF-1.7\\nconteudo sintetico');
  const { cliente, chamadas } = criarClienteFake(pdf);
  const storage = criarArmazenamentoSupabase(configuracao(cliente));

  const salvo = await storage.salvar({ chave: 'lote_123', buffer: pdf });
  assert.equal(salvo.tamanhoBytes, pdf.length);
  assert.equal(chamadas.filter(c => c.tipo === 'auth').length, 1);
  const chamadaUpload = chamadas.find(c => c.tipo === 'upload');
  assert.equal(chamadaUpload.bucket, 'confere-pdfs-testes');
  assert.equal(chamadaUpload.path, 'confere-pdfs/lote_123.pdf');
  assert.equal(chamadaUpload.options.contentType, 'application/pdf');
  assert.equal(chamadaUpload.options.upsert, false);

  const lido = await storage.ler('lote_123');
  assert.deepEqual(lido.buffer, pdf);
  await storage.remover('lote_123');
  assert.deepEqual(chamadas.at(-1).paths, ['confere-pdfs/lote_123.pdf']);
  assert.equal(chamadas.filter(c => c.tipo === 'getSession').length, 3);
  assert.equal(chamadas.filter(c => c.tipo === 'auth').length, 1);
});

test('Supabase recusa uma sessão autenticada com UID diferente do autorizado', async () => {
  const pdf = Buffer.from('%PDF-1.7\\nconteudo sintetico');
  const { cliente, chamadas, definirSessao } = criarClienteFake(pdf);
  definirSessao({
    access_token: 'jwt-de-outra-conta',
    user: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
  });
  const storage = criarArmazenamentoSupabase(configuracao(cliente));

  await assert.rejects(
    storage.salvar({ chave: 'nao_autorizado', buffer: pdf }),
    erro => erro.codigo === 'SUPABASE_IDENTIDADE_DIVERGENTE' && erro.statusHttp === 503
  );
  assert.equal(chamadas.some(c => c.tipo === 'upload'), false);
  assert.equal(chamadas.some(c => c.tipo === 'auth'), false);
});

test('Supabase exige UID válido da identidade técnica', () => {
  const base = configuracao({});
  assert.throws(
    () => criarArmazenamentoSupabase({ ...base, usuarioId: '' }),
    erro => erro.codigo === 'SUPABASE_CONFIGURACAO_INCOMPLETA'
  );
  assert.throws(
    () => criarArmazenamentoSupabase({ ...base, usuarioId: 'uid-invalido' }),
    erro => erro.codigo === 'SUPABASE_USUARIO_ID_INVALIDO'
  );
});

test('Supabase rejeita URL sem TLS, configuração ausente e prefixo inseguro', () => {
  const base = { ...configuracao({}) };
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
  const storage = criarArmazenamentoSupabase(configuracao(cliente));
  await assert.rejects(storage.ler('lote_404'), e => e.codigo === 'ARQUIVO_NAO_ENCONTRADO' && e.statusHttp === 404);
});
