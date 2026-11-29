-- Executar somente no SQL Editor do projeto Supabase de HOMOLOGAÇÃO.
-- Antes: criar uma identidade Auth dedicada e definir app_metadata:
-- {"confere_storage": "true"}
-- Não executar no Neon nem no banco do Sistema Atendimento.
-- Estas políticas permitem apenas INSERT, SELECT e DELETE no bucket/pasta indicados.
-- Não concedem UPDATE nem acesso a outros buckets/diretórios. A permissão SELECT também pode listar metadados somente dentro deste prefixo autorizado.

create policy "confere_storage_insert_only_prefix"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and (auth.jwt() -> 'app_metadata' ->> 'confere_storage') = 'true'
);

create policy "confere_storage_select_only_prefix"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and (auth.jwt() -> 'app_metadata' ->> 'confere_storage') = 'true'
);

create policy "confere_storage_delete_only_prefix"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and (auth.jwt() -> 'app_metadata' ->> 'confere_storage') = 'true'
);
