-- Executar somente no SQL Editor do projeto Supabase de HOMOLOGAÇÃO.
-- Antes: criar uma identidade Auth dedicada no Dashboard e copiar seu UUID.
-- Substituir o marcador SUBSTITUIR-PELO-UUID-DO-USUARIO-AUTH abaixo pelo UUID exato.
-- Não executar no Neon nem no banco do Sistema Atendimento.
-- Estas políticas permitem INSERT, SELECT e DELETE apenas para essa identidade,
-- dentro do bucket/pasta definidos. Não concedem UPDATE nem acesso a outros diretórios.
-- A permissão SELECT também permite listar metadados somente dentro do prefixo autorizado.

create policy "confere_storage_insert_only_prefix"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text = 'SUBSTITUIR-PELO-UUID-DO-USUARIO-AUTH'
);

create policy "confere_storage_select_only_prefix"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text = 'SUBSTITUIR-PELO-UUID-DO-USUARIO-AUTH'
);

create policy "confere_storage_delete_only_prefix"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text = 'SUBSTITUIR-PELO-UUID-DO-USUARIO-AUTH'
);
