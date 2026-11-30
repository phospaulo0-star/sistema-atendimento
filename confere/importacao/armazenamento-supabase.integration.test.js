'use strict';

// Teste REAL e opt-in do RLS no Supabase Storage.
// Usa somente um PDF sintético e duas contas Auth. Não requer service_role.
// Configure as variáveis apenas no ambiente local protegido; nunca as grave no Git.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const NOMES_ENV = [
  'CONFERE_SUPABASE_URL',
  'CONFERE_SUPABASE_PUBLISHABLE_KEY',
  'CONFERE_SUPABASE_STORAGE_EMAIL',
  'CONFERE_SUPABASE_STORAGE_PASSWORD',
  'CONFERE_SUPABASE_STORAGE_USER_ID',
  'CONFERE_SUPABASE_TEST_DENIED_EMAIL',
  'CONFERE_SUPABASE_TEST_DENIED_PASSWORD'
];
const ausentes = NOMES_ENV.filter(nome => !process.env[nome]);
const habilitado = ausentes.length === 0;

test('Supabase RLS: identidade técnica permitida e segunda identidade bloqueada', {
  skip: habilitado ? false : `Teste externo não configurado; faltam variáveis: ${ausentes.join(', ')}`
}, async () => {
  const { createClient } = require('@supabase/supabase-js');
  const url = process.env.CONFERE_SUPABASE_URL;
  const chave = process.env.CONFERE_SUPABASE_PUBLISHABLE_KEY;
  const bucket = process.env.CONFERE_SUPABASE_STORAGE_BUCKET || 'confere-pdfs-testes';
  const prefixo = process.env.CONFERE_SUPABASE_STORAGE_PREFIX || 'confere-pdfs';
  const uidPermitido = process.env.CONFERE_SUPABASE_STORAGE_USER_ID.toLowerCase();

  const opcoes = {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    }
  };
  const tecnico = createClient(url, chave, opcoes);
  const secundario = createClient(url, chave, opcoes);

  const [loginTecnico, loginSecundario] = await Promise.all([
    tecnico.auth.signInWithPassword({
      email: process.env.CONFERE_SUPABASE_STORAGE_EMAIL,
      password: process.env.CONFERE_SUPABASE_STORAGE_PASSWORD
    }),
    secundario.auth.signInWithPassword({
      email: process.env.CONFERE_SUPABASE_TEST_DENIED_EMAIL,
      password: process.env.CONFERE_SUPABASE_TEST_DENIED_PASSWORD
    })
  ]);

  assert.ifError(loginTecnico.error);
  assert.ifError(loginSecundario.error);
  assert.equal(loginTecnico.data.user.id.toLowerCase(), uidPermitido,
    'A primeira conta precisa ser exatamente a identidade técnica autorizada.');
  assert.notEqual(loginSecundario.data.user.id.toLowerCase(), uidPermitido,
    'A segunda conta precisa ter UUID diferente e não autorizado.');

  const idTeste = `rls-${randomUUID()}`;
  const caminhoPermitido = `${prefixo}/${idTeste}.pdf`;
  const caminhoTentativa = `${prefixo}/${idTeste}-nao-autorizado.pdf`;
  const pdfSintetico = Buffer.from('%PDF-1.4\\n% CONFERE RLS TESTE SINTETICO\\n%%EOF\\n', 'utf8');
  let tentativaSecundariaCriouObjeto = false;

  try {
    const envioTecnico = await tecnico.storage.from(bucket).upload(
      caminhoPermitido,
      pdfSintetico,
      { contentType: 'application/pdf', cacheControl: '0', upsert: false }
    );
    assert.ifError(envioTecnico.error);
    assert.ok(envioTecnico.data?.path, 'A identidade técnica deve conseguir enviar o PDF sintético.');

    const leituraTecnico = await tecnico.storage.from(bucket).download(caminhoPermitido);
    assert.ifError(leituraTecnico.error);
    assert.ok(leituraTecnico.data, 'A identidade técnica deve conseguir baixar seu PDF sintético.');
    assert.deepEqual(
      Buffer.from(await leituraTecnico.data.arrayBuffer()),
      pdfSintetico,
      'O conteúdo baixado deve ser idêntico ao PDF sintético enviado.'
    );

    const envioSecundario = await secundario.storage.from(bucket).upload(
      caminhoTentativa,
      pdfSintetico,
      { contentType: 'application/pdf', cacheControl: '0', upsert: false }
    );
    tentativaSecundariaCriouObjeto = !envioSecundario.error;
    assert.ok(envioSecundario.error,
      'A segunda identidade não autorizada NÃO pode enviar arquivos ao prefixo protegido.');

    const leituraSecundaria = await secundario.storage.from(bucket).download(caminhoPermitido);
    assert.ok(leituraSecundaria.error || !leituraSecundaria.data,
      'A segunda identidade não autorizada NÃO pode baixar o arquivo protegido.');

    // DELETE pode responder sem erro mesmo quando RLS filtra zero linhas.
    // Por isso, a prova é verificar em seguida que a identidade técnica ainda lê o objeto.
    const exclusaoSecundaria = await secundario.storage.from(bucket).remove([caminhoPermitido]);
    const leituraAposTentativa = await tecnico.storage.from(bucket).download(caminhoPermitido);
    assert.ifError(leituraAposTentativa.error);
    assert.ok(leituraAposTentativa.data,
      'A tentativa de exclusão pela segunda identidade não pode remover o arquivo protegido.');

    const exclusaoTecnica = await tecnico.storage.from(bucket).remove([caminhoPermitido]);
    assert.ifError(exclusaoTecnica.error);
    const leituraAposExclusao = await tecnico.storage.from(bucket).download(caminhoPermitido);
    assert.ok(leituraAposExclusao.error || !leituraAposExclusao.data,
      'A identidade técnica deve conseguir excluir o próprio arquivo sintético.');

    // Evita deixar objeto de teste caso uma política permissiva tenha aceitado o envio indevido.
    if (tentativaSecundariaCriouObjeto) {
      await tecnico.storage.from(bucket).remove([caminhoTentativa]);
      assert.fail('A segunda identidade conseguiu enviar arquivo; RLS está permissivo demais.');
    }

    assert.ok(true, 'RLS confirmou permissões e bloqueios esperados.');
  } finally {
    // Limpeza restrita aos dois nomes aleatórios deste teste, no prefixo autorizado.
    await tecnico.storage.from(bucket).remove([caminhoPermitido, caminhoTentativa]).catch(() => {});
    await tecnico.auth.signOut().catch(() => {});
    await secundario.auth.signOut().catch(() => {});
  }
});
