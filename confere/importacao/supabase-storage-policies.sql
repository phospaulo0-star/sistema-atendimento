-- Executar somente no SQL Editor do projeto Supabase de HOMOLOGAÇÃO.
-- Identidade Auth técnica confirmada no Dashboard em 2026-11-30.
-- Não executar no Neon nem no banco do Sistema Atendimento.
-- Estas políticas permitem INSERT, SELECT e DELETE apenas para essa identidade,
-- dentro do bucket/pasta definidos. Não concedem UPDATE nem acesso a outros diretórios.
-- A permissão SELECT também permite listar metadados somente dentro do prefixo autorizado.

create policy "confer_storage_insert_only_prefix"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text = '7a9696d9-5195-4375-83a9-6714b4d68fb5'
);

create policy "confer_storage_select_only_prefix"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text = '7a9696d9-5195-4375-83a9-6714b4d68fb5'
);

create policy "confer_storage_delete_only_prefix"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'confere-pdfs-testes'
  and (storage.foldername(name))[1] = 'confere-pdfs'
  and auth.uid()::text = '7a9696d9-5195-4375-83a9-6714b4d68fb5'
);
