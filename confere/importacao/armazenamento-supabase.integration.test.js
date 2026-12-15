'use strict';

// Teste REAL e opt-in do RLS no Supabase Storage.
// Usa somente PDFs sintéticos e duas contas Auth autorizadas. Não requer service_role.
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
  'CONFERE_SUPABASE_STORAGE_SECOND_EMAIL',
  'CONFERE_SUPABASE_STORAGE_SECOND_PASSWORD',
  'CONFERE_SUPABASE_STORAGE_SECOND_USER_ID'
];
const ausentes = NOMES_ENV.filter(nome => !process.env[nome]);
const habilitado = ausentes.length === 0;

test('Supabase RLS: as duas identidades autorizadas enviam, consultam e excluem PDFs', {
  skip: habilitado ? false : `Teste externo não configurado; faltam variáveis: ${ausentes.join(', ')}`
}, async () => {
  const { createClient } = require('@supabase/supabase-js');
  const url = process.env.CONFERE_SUPABASE_URL;
  const chave = process.env.CONFERE_SUPABASE_PUBLISHABLE_KEY;
  const bucket = process.env.CONFERE_SUPABASE_STORAGE_BUCKET || 'confere-pdfs-testes';
  const prefixo = process.env.CONFERE_SUPABASE_STORAGE_PREFIX || 'confere-pdfs';

  const contas = [
    {
      nome: 'primeira',
      email: process.env.CONFERE_SUPABASE_STORAGE_EMAIL,
      senha: process.env.CONFERE_SUPABASE_STORAGE_PASSWORD,
      uid: process.env.CONFERE_SUPABASE_STORAGE_USER_ID.toLowerCase()
    },
    {
      nome: 'segunda',
      email: process.env.CONFERE_SUPABASE_STORAGE_SECOND_EMAIL,
      senha: process.env.CONFERE_SUPABASE_STORAGE_SECOND_PASSWORD,
      uid: process.env.CONFERE_SUPABASE_STORAGE_SECOND_USER_ID.toLowerCase()
    }
  ];

  assert.notEqual(contas[0].uid, contas[1].uid,
    'As duas contas autorizadas precisam possuir UUIDs diferentes.');
  const idsEsperados = new Set([
    '9288b0cd-e783-4a86-8baf-0149a8dce2bd',
    '7a9696d9-5195-4375-83a9-6714b4d68fb5'
  ]);
  for (const conta of contas) {
    assert.ok(idsEsperados.has(conta.uid),
      `O UUID configurado para a conta ${conta.nome} não corresponde a um dos dois usuários autorizados.`);
  }

  const opcoes = {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
      detectSessionInUrl: false
    }
  };
  const clientes = contas.map(() => createClient(url, chave, opcoes));
  const caminhos = contas.map(conta =>
    `${prefixo}/rls-${conta.nome}-${randomUUID()}.pdf`
  );

  try {
    const logins = await Promise.all(clientes.map((cliente, indice) =>
      cliente.auth.signInWithPassword({
        email: contas[indice].email,
        password: contas[indice].senha
      })
    ));

    const identidadeAutorizada = uid => {
      if (uid === '9288b0cd-e783-4a86-8baf-0149a8dce2bd') return 'UUID autorizado da primeira conta';
      if (uid === '7a9696d9-5195-4375-83a9-6714b4d68fb5') return 'UUID autorizado da segunda conta';
      return 'UUID não reconhecido';
    };
    for (let i = 0; i < logins.length; i++) {
      assert.ifError(logins[i].error);
      const uidRetornado = logins[i].data.user.id.toLowerCase();
      console.log(`Diagnóstico seguro — conta ${contas[i].nome}: login retornou [${identidadeAutorizada(uidRetornado)}]; segredo configurado contém [${identidadeAutorizada(contas[i].uid)}].`);
      assert.equal(uidRetornado, contas[i].uid,
        `A conta ${contas[i].nome} precisa corresponder ao UUID configurado.`);
    }

    const pdfSintetico = Buffer.from('%PDF-1.4\\n% CONFERE RLS TESTE SINTETICO\\n%%EOF\\n', 'utf8');
    // Cada conta envia seu próprio PDF; a outra conta consulta e exclui.
    for (let i = 0; i < contas.length; i++) {
      const outro = 1 - i;
      const armazenamentoDono = clientes[i].storage.from(bucket);
      const armazenamentoOutro = clientes[outro].storage.from(bucket);

      const envio = await armazenamentoDono.upload(caminhos[i], pdfSintetico, {
        contentType: 'application/pdf',
        cacheControl: '0',
        upsert: false
      });
      assert.ifError(envio.error);
      assert.ok(envio.data?.path, `A conta ${contas[i].nome} deve conseguir enviar PDF.`);

      const leituraDono = await armazenamentoDono.download(caminhos[i]);
      assert.ifError(leituraDono.error);
      assert.ok(leituraDono.data, `A conta ${contas[i].nome} deve conseguir consultar PDF.`);
      assert.deepEqual(Buffer.from(await leituraDono.data.arrayBuffer()), pdfSintetico);

      const leituraOutraConta = await armazenamentoOutro.download(caminhos[i]);
      assert.ifError(leituraOutraConta.error);
      assert.ok(leituraOutraConta.data,
        `A conta ${contas[outro].nome} também deve conseguir consultar o PDF.`);

      const exclusaoOutraConta = await armazenamentoOutro.remove([caminhos[i]]);
      console.log(`Diagnóstico seguro — exclusão por conta ${contas[outro].nome}: erro=${exclusaoOutraConta.error ? (exclusaoOutraConta.error.statusCode || exclusaoOutraConta.error.status || exclusaoOutraConta.error.code || 'sim') : 'nenhum'}; objetos retornados=${Array.isArray(exclusaoOutraConta.data) ? exclusaoOutraConta.data.length : 'não informado'}.`);
      assert.ifError(exclusaoOutraConta.error);
      // Confirma a remoção pela listagem de metadados, evitando falso positivo de cache no download.
      const nomeArquivo = caminhos[i].split('/').pop();
      const verificacaoListagem = await armazenamentoDono.list(prefixo, { search: nomeArquivo, limit: 100 });
      assert.ifError(verificacaoListagem.error);
      const aindaListado = (verificacaoListagem.data || []).some(item => item.name === nomeArquivo);
      console.log(`Diagnóstico seguro — listagem após exclusão pela conta proprietária ${contas[i].nome}: arquivo ainda listado=${aindaListado}.`);
      assert.equal(aindaListado, false,
        `A conta ${contas[outro].nome} deve conseguir excluir o PDF.`);
    }
  } finally {
    // Limpeza limitada aos nomes aleatórios criados exclusivamente por este teste.
    for (const cliente of clientes) {
      await cliente.storage.from(bucket).remove(caminhos).catch(() => {});
      await cliente.auth.signOut().catch(() => {});
    }
  }
});
