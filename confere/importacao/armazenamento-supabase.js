'use strict';

const { ArmazenamentoPdfError, validarBufferPdf, MAX_PDF_BYTES } = require('./armazenamento-pdf');

function criarArmazenamentoSupabase({
  url,
  chavePublicavel,
  email,
  senha,
  usuarioId,
  bucket = 'confere-pdfs-testes',
  prefixo = 'confere-pdfs',
  client: clienteFornecido
} = {}) {
  const projetoUrl = String(url || '').trim();
  const publicavel = String(chavePublicavel || '').trim();
  const usuarioEmail = String(email || '').trim();
  const usuarioSenha = String(senha || '');
  const idUsuario = String(usuarioId || '').trim();
  const nomeBucket = String(bucket || '').trim();
  const pasta = String(prefixo || '').trim().split('/').filter(Boolean).join('/');

  let endpoint;
  try { endpoint = new URL(projetoUrl); } catch {
    throw new ArmazenamentoPdfError('SUPABASE_URL_INVALIDA', 'URL do projeto Supabase inválida.', 503);
  }
  if (endpoint.protocol !== 'https:') {
    throw new ArmazenamentoPdfError('SUPABASE_TLS_OBRIGATORIO', 'O Supabase Storage exige endpoint HTTPS.', 503);
  }
  if (!publicavel || !usuarioEmail || !usuarioSenha || !idUsuario || !nomeBucket) {
    throw new ArmazenamentoPdfError('SUPABASE_CONFIGURACAO_INCOMPLETA', 'Configuração privada do Supabase Storage incompleta.', 503);
  }
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(idUsuario)) {
    throw new ArmazenamentoPdfError('SUPABASE_USUARIO_ID_INVALIDO', 'Identificador da identidade técnica inválido.', 503);
  }
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(nomeBucket)) {
    throw new ArmazenamentoPdfError('SUPABASE_BUCKET_INVALIDO', 'Bucket Supabase inválido.', 503);
  }
  if (!pasta || pasta.split('/').some(parte => parte === '.' || parte === '..' || !/^[a-zA-Z0-9._-]{1,80}$/.test(parte))) {
    throw new ArmazenamentoPdfError('SUPABASE_PREFIXO_INVALIDO', 'Prefixo privado do Supabase inválido.', 503);
  }

  let cliente = clienteFornecido;
  if (!cliente) {
    const { createClient } = require('@supabase/supabase-js');
    cliente = createClient(projetoUrl, publicavel, {
      auth: {
        autoRefreshToken: true,
        persistSession: false,
        detectSessionInUrl: false
      },
      global: { headers: { 'X-Client-Info': 'confere-pavilhoes-storage' } }
    });
  }

  let autenticacaoEmAndamento;
  async function autenticar() {
    if (!autenticacaoEmAndamento) {
      const tarefa = (async () => {
        let sessao = null;
        try {
          const resposta = await cliente.auth.getSession();
          if (!resposta.error) sessao = resposta.data?.session || null;
        } catch {
          // Se não houver sessão recuperável, autentica novamente abaixo.
        }

        if (!sessao?.access_token) {
          const resposta = await cliente.auth.signInWithPassword({
            email: usuarioEmail,
            password: usuarioSenha
          });
          if (resposta.error || !resposta.data?.session?.access_token) {
            throw new ArmazenamentoPdfError(
              'SUPABASE_AUTENTICACAO_FALHOU',
              'Não foi possível autenticar a identidade técnica do armazenamento.',
              503
            );
          }
          sessao = resposta.data.session;
        }

        if (String(sessao.user?.id || '').toLowerCase() !== idUsuario.toLowerCase()) {
          throw new ArmazenamentoPdfError(
            'SUPABASE_IDENTIDADE_DIVERGENTE',
            'A conta autenticada não corresponde à identidade técnica autorizada para o armazenamento.',
            503
          );
        }
      })();
      autenticacaoEmAndamento = tarefa;
      try {
        await tarefa;
      } finally {
        if (autenticacaoEmAndamento === tarefa) autenticacaoEmAndamento = null;
      }
    } else {
      await autenticacaoEmAndamento;
    }
  }

  function resolverCaminho(chave) {
    const id = String(chave || '');
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) {
      throw new ArmazenamentoPdfError('IDENTIFICADOR_INVALIDO', 'Chave de arquivo inválida.', 400);
    }
    return `${pasta}/${id}.pdf`;
  }

  async function verificarErro(erro, operacao) {
    if (!erro) return;
    const status = Number(erro.statusCode || erro.status || 0);
    if (operacao === 'ler' && (status === 404 || /not found|object not found/i.test(String(erro.message || '')))) {
      throw new ArmazenamentoPdfError('ARQUIVO_NAO_ENCONTRADO', 'PDF não encontrado no armazenamento privado.', 404);
    }
    throw new ArmazenamentoPdfError(
      'SUPABASE_STORAGE_FALHOU',
      'A operação no armazenamento privado não foi concluída.',
      status >= 400 && status < 500 ? status : 502
    );
  }

  return {
    async salvar({ chave, buffer }) {
      const hash = validarBufferPdf(buffer);
      const caminho = resolverCaminho(chave);
      await autenticar();
      const { data, error } = await cliente.storage.from(nomeBucket).upload(caminho, buffer, {
        contentType: 'application/pdf',
        cacheControl: '0',
        upsert: false
      });
      await verificarErro(error, 'salvar');
      return { chave, tamanhoBytes: buffer.length, hashArquivoSha256: hash, caminho: data?.path || caminho };
    },
    async ler(chave) {
      const caminho = resolverCaminho(chave);
      await autenticar();
      const { data, error } = await cliente.storage.from(nomeBucket).download(caminho);
      await verificarErro(error, 'ler');
      if (!data || typeof data.arrayBuffer !== 'function') {
        throw new ArmazenamentoPdfError('SUPABASE_CORPO_INVALIDO', 'O armazenamento retornou um conteúdo inválido.', 502);
      }
      const buffer = Buffer.from(await data.arrayBuffer());
      if (buffer.length > MAX_PDF_BYTES) {
        throw new ArmazenamentoPdfError('PDF_MUITO_GRANDE', 'O PDF armazenado excede o limite permitido.', 413);
      }
      const hash = validarBufferPdf(buffer);
      return { buffer, tamanhoBytes: buffer.length, hashArquivoSha256: hash };
    },
    async remover(chave) {
      const caminho = resolverCaminho(chave);
      await autenticar();
      const { error } = await cliente.storage.from(nomeBucket).remove([caminho]);
      await verificarErro(error, 'remover');
    }
  };
}

module.exports = { criarArmazenamentoSupabase };
