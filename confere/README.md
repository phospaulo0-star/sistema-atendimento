# CONFERE DOS PAVILHÕES

Módulo em desenvolvimento isolado na branch `feature/confere-pavilhoes`.

## Regras de isolamento

- O CONFERE permanece no servidor e na estrutura próprios; não modifica os módulos do Sistema Atendimento.
- Não registrar rotas do CONFERE no servidor principal.
- Não executar SQL contra o Neon de produção nem usar `DATABASE_URL` como fallback.
- O serviço Render do CONFERE é separado, com deploy manual e auto-deploy desligado.
- Toda alteração permanece nesta branch até revisão e aprovação.

## Importação por PDF

- Um PDF separado por pavilhão/área; a área é informada explicitamente e conferida no servidor.
- A rota `POST /imports/upload?areaId=<id>` recebe o corpo binário do PDF (não aceita dados de extração enviados pelo navegador).
- O servidor exige sessão autenticada, perfil autorizado, vínculo à área, senha diária da conta e revalidação da sessão/vínculo durante a transação.
- O endpoint `POST /imports/:importacaoId/validar` lê a chave privada associada ao lote no campo JSONB `resumo`, recupera o arquivo do armazenamento e executa o parser exclusivamente no servidor. A permissão de validação é exclusiva do Responsável vinculado à área.
- Assinatura e tamanho (máximo 25 MB) são verificados e o hash SHA-256 é calculado no servidor.
- A resposta contém apenas identificadores e metadados mínimos do lote; não retorna nomes, linhas ou dados pessoais extraídos.
- O PDF original fica em armazenamento privado separado, não no PostgreSQL.
- Sem backend persistente configurado, o endpoint responde HTTP 503 e não aceita nem registra o PDF.
- A integração da rota está implementada, mas CI e teste ponta a ponta com banco de homologação ainda precisam confirmar o fluxo completo.
- O backend local de desenvolvimento/testes grava com permissões restritas e nomes UUID. Em Render, filesystem local só pode ser usado sob volume persistente montado em `/var/data`; o disco efêmero é bloqueado.
- O adaptador AWS S3 permanece como alternativa técnica anterior, mas não é o provedor escolhido para esta homologação. Não configurar credenciais AWS nem definir `CONFERE_PDF_S3_READY=true`.
- A opção atual de homologação é o Supabase Storage, no projeto separado em São Paulo (`sa-east-1`), com bucket privado `confere-pdfs-testes`, limite de 25 MB e MIME `application/pdf`.
- O bucket deve continuar sem acesso público. As políticas específicas estão documentadas em `importacao/supabase-storage-policies.sql` e restringem INSERT, SELECT e DELETE ao UUID confirmado da identidade Auth técnica, ao bucket e ao primeiro diretório `confere-pdfs`.
- O prazo de guarda dos originais continua sem expiração automática até aprovação formal da política institucional. Não configurar expurgo automático.
- A ausência de expurgo automático não significa retenção definitiva. O prazo e o procedimento de descarte deverão seguir a tabela de temporalidade e as regras institucionais aplicáveis, com autorização e auditoria.

## Supabase Storage (homologação)

- Foi preparado um adaptador de armazenamento pela API oficial `@supabase/supabase-js`, usando somente chave publishable/anon e uma identidade Auth técnica dedicada.
- O adaptador não usa as chaves S3 de acesso do projeto nem a chave `service_role`, pois essas credenciais podem contornar RLS ou conceder acesso amplo.
- O bucket `confere-pdfs-testes` deve permanecer privado, com limite de 25 MB e MIME `application/pdf`.
- As políticas RLS cadastradas permitem INSERT, SELECT e DELETE somente ao UUID exato da identidade Auth técnica, dentro do bucket `confere-pdfs-testes` e do primeiro diretório `confere-pdfs`. Não há política UPDATE. SELECT também permite listar metadados dentro do prefixo autorizado.
- O arquivo `importacao/supabase-storage-policies.sql` foi atualizado com o UUID confirmado em 30/11/2026. Ele documenta as mesmas três políticas já cadastradas no projeto de homologação; não execute novamente o SQL sem antes verificar as políticas existentes, para evitar erro de nomes duplicados.
- A senha da identidade técnica, a chave publishable e demais credenciais ficam somente em variáveis protegidas do ambiente local/serviço. Nunca usar chave `service_role`, segredo S3 ou credenciais no Git, banco ou mensagens.
- O cliente Supabase mantém a sessão técnica em memória e renova o token pela biblioteca oficial; a identidade técnica não é a identidade dos usuários do CONFERE. A autorização de cada operador continua sendo verificada pelo servidor do CONFERE antes das operações.
- O adaptador Supabase permanece BLOQUEADO por padrão. Exige bucket, URL, chave publishable, e-mail, senha, UUID da identidade técnica e `CONFERE_SUPABASE_STORAGE_READY=true`.
- Não habilitar READY antes de concluir os testes reais de isolamento abaixo. Não configurar variáveis no Render nem fazer deploy nesta fase.
- O uso é exclusivamente de homologação com arquivos sintéticos/sanitizados. Não enviar documentos reais de custodiados.

### Execução do teste RLS pelo GitHub Actions

Também existe o workflow manual `.github/workflows/confere-supabase-rls.yml`, restrito a esta branch e sem execução automática. Ele usa somente GitHub Actions Secrets e o PDF sintético do teste; não publica credenciais nos logs, não usa `service_role`, não acessa Neon e não faz deploy.

Antes de executar, cadastre em **Settings → Secrets and variables → Actions → New repository secret** os sete secrets abaixo. Use os valores diretamente no formulário do GitHub; nunca os envie pelo chat nem os grave em arquivos do repositório:

- `CONFERE_SUPABASE_URL`
- `CONFERE_SUPABASE_PUBLISHABLE_KEY`
- `CONFERE_SUPABASE_STORAGE_EMAIL`
- `CONFERE_SUPABASE_STORAGE_PASSWORD`
- `CONFERE_SUPABASE_STORAGE_USER_ID`
- `CONFERE_SUPABASE_TEST_DENIED_EMAIL`
- `CONFERE_SUPABASE_TEST_DENIED_PASSWORD`

Depois, abra **Actions → Teste RLS do Supabase - CONFERE → Run workflow**, selecione a branch `feature/confere-pavilhoes`, marque a confirmação `executar_teste_rls` e inicie. O padrão é desmarcado; sem confirmação explícita o job não executa. Se algum secret estiver ausente, a etapa de pré-verificação interrompe o job sem imprimir valores.

O workflow instala apenas as dependências do diretório `confere/` e executa `npm run test:integration:supabase`. O adaptador de armazenamento permanece bloqueado mesmo se o teste passar; habilitação e deploy exigem revisão separada e não são realizados por este workflow.

### Teste real de isolamento RLS (opt-in)

O arquivo `importacao/armazenamento-supabase.integration.test.js` executa um teste externo real, separado dos testes simulados. Ele autentica a identidade técnica e uma segunda conta Auth temporária, confirma os UUIDs e usa somente um PDF sintético aleatório no bucket de homologação.

1. No Dashboard do Supabase de homologação, em **Authentication → Users**, crie uma segunda conta temporária com e-mail controlado por você e senha forte e exclusiva. Confirme o e-mail dessa conta. Não conceda a ela nenhuma política ou permissão especial.
2. Não use a identidade técnica como segunda conta. O UUID da segunda conta deve ser diferente do UUID autorizado nas políticas.
3. No computador local confiável, configure as variáveis de ambiente abaixo. Não as coloque no Git, em arquivos versionados, no banco ou no chat:
   - `CONFERE_SUPABASE_URL`
   - `CONFERE_SUPABASE_PUBLISHABLE_KEY`
   - `CONFERE_SUPABASE_STORAGE_EMAIL`
   - `CONFERE_SUPABASE_STORAGE_PASSWORD`
   - `CONFERE_SUPABASE_STORAGE_USER_ID`
   - `CONFERE_SUPABASE_TEST_DENIED_EMAIL`
   - `CONFERE_SUPABASE_TEST_DENIED_PASSWORD`
   - Opcional: `CONFERE_SUPABASE_STORAGE_BUCKET` e `CONFERE_SUPABASE_STORAGE_PREFIX` (padrões: `confere-pdfs-testes` e `confere-pdfs`).
4. No diretório `confere/`, execute `npm run test:integration:supabase`.
5. O teste verifica que a identidade técnica consegue enviar, baixar e excluir o PDF sintético; a segunda identidade não consegue enviar nem baixar, e sua tentativa de exclusão não remove o objeto.
6. O teste limpa os objetos aleatórios criados e encerra as duas sessões. Se qualquer verificação falhar, interrompa a homologação e revise as políticas; não habilite upload.
7. Depois do teste, remova a conta temporária pelo Dashboard se não for mais necessária.

O teste não usa `service_role`, não acessa o Neon e não configura o Render. Se as variáveis não estiverem definidas, o teste é marcado como ignorado. Nunca envie as credenciais pelo chat.

## Validação e segurança dos dados

- O parser em `importacao/leitor-pdf.js` processa no servidor, limita 300 páginas e verifica a integridade.
- `servico-validacao-pdf.js` valida sessão, perfil, vínculo, senha diária e hash do arquivo, registrando apenas o envelope técnico mínimo.
- Extração estruturada precisa ser calibrada com PDFs sanitizados representativos das oito áreas.
- PDF incompleto/corrompido/ilegível ou com inconsistências relevantes não gera candidatos de ausência nem substitui a última fotografia válida.
- Nenhum interno será excluído automaticamente por ausência. Toda decisão depende de revisão humana e trilha de auditoria.

## Arquitetura

- `seguranca/`: autenticação, sessões, permissões e senhas diárias.
- `database/`: pool isolado e migrations do schema `confere`; aplicação não executa migrations automaticamente.
- `importacao/`: leitor, armazenamento privado, rotas e serviços de validação.
- `public/`: interface exclusiva do CONFERE.
- Senha diária válida das 08:00 às 08:00 em `America/Campo_Grande`.
- Sessões sem timeout por inatividade conforme decisão do projeto; logout manual revoga a sessão.

## Homologação

- Serviço exclusivo `confere-pavilhoes-homologacao`, branch `feature/confere-pavilhoes`, deploy manual.
- Build: `npm install --prefix confere --omit=dev`; inicialização: `node confere/server.js`.
- O serviço está no plano Free e não tem armazenamento persistente configurado. Portanto, mantenha `CONFERE_PDF_STORAGE` vazio. O upload responderá 503.
- Não carregar PDFs reais nesta fase.
- Não publicar nem sincronizar o Render automaticamente a partir deste trabalho.

## Testes

No diretório `confere/`:
- `npm test`: testes simulados de autenticação, autorização, senha diária, importação e armazenamento.
- `npm run test:integration:supabase`: teste real de isolamento RLS, somente quando as variáveis locais estiverem configuradas.
- `npm run check`: verificação sintática dos arquivos JavaScript.

## Próximas decisões

1. Concluir e registrar o teste real de isolamento RLS com as duas identidades e PDF sintético.
2. Manter o adaptador bloqueado até revisão dos resultados e autorização expressa.
3. Aprovar formalmente prazo de guarda, descarte e auditoria; até lá, manter expurgo automático desativado.
4. Calibrar extração estruturada, staging e tela de revisão.
5. Revisar migrations antes de qualquer alteração no Neon de homologação.
6. Integrar ao sistema principal somente após autorização expressa.
