-- Executar somente no SQL Editor do projeto Supabase de HOMOLOGAÇÃO.
-- Não executar no Neon nem no banco do Sistema Atendimento.
-- As duas contas Auth confirmadas têm INSERT, SELECT e DELETE no bucket/pasta.
-- Não concede UPDATE nem acesso a outros buckets ou diretórios.

-- Remove as versões anteriores para permitir reaplicar este script sem duplicar políticas.
drop policy if exists "confere_storage_insert_only_prefix" on storage.objects;
drop policy if exists "confere_storage_select_only_prefix" on storage.objects;
drop policy if exists "confere_storage_delete_only_prefix" on storage.objects;
drop policy if exists "confer_storage_insert_only_prefix" on storage.objects;
drop policy if exists "confer_storage_select_only_prefix" on storage.objects;
drop policy if exists "confer_storage_delete_only_prefix" on storage.objects;

create policy "confere_storage_insert_only_prefix"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text in (
    '9288b0cd-e783-4a86-8baf-0149a8dce2bd',
    '7a9696d9-5195-4375-83a9-6714b4d68fb5'
  )
);

create policy "confere_storage_select_only_prefix"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text in (
    '9288b0cd-e783-4a86-8baf-0149a8dce2bd',
    '7a9696d9-5195-4375-83a9-6714b4d68fb5'
  )
);

create policy "confere_storage_delete_only_prefix"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text in (
    '9288b0cd-e783-4a86-8baf-0149a8dce2bd',
    '7a9696d9-5195-4375-83a9-6714b4d68fb5'
  )
);
