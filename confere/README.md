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
- O bucket deve continuar sem acesso público. As políticas específicas estão documentadas em `importacao/supabase-storage-policies.sql` e dependem do UUID exato da identidade Auth técnica, validado também pelo adaptador antes de cada operação.
- O prazo de guarda dos originais continua sem expiração automática até aprovação formal da política institucional. Não configurar expurgo automático.
- A ausência de expurgo automático não significa retenção definitiva. O prazo e o procedimento de descarte deverão seguir a tabela de temporalidade e as regras institucionais aplicáveis, com autorização e auditoria.

## Supabase Storage (homologação)

- Foi preparado um adaptador de armazenamento pela API oficial `@supabase/supabase-js`, usando somente chave publishable/anon e uma identidade técnica dedicada do Supabase Auth.
- O adaptador não usa as chaves S3 de acesso do projeto nem a chave `service_role`, pois essas credenciais podem contornar RLS ou conceder acesso amplo.
- O bucket `confere-pdfs-testes` deve permanecer privado, com limite de 25 MB e MIME `application/pdf`.
- A política RLS restringe INSERT, SELECT e DELETE ao UUID exato da identidade Auth técnica, ao bucket `confere-pdfs-testes` e ao primeiro diretório `confere-pdfs`. Não concede UPDATE nem acesso a outros buckets/pastas. A permissão SELECT também pode listar metadados dentro do prefixo autorizado; os nomes dos objetos são UUIDs. O SQL usa um marcador que precisa ser substituído pelo UUID copiado do usuário Auth antes de executar.
- A senha da identidade técnica, a chave publishable e o UUID autorizado ficam somente em variáveis protegidas do serviço. Nunca usar chave `service_role`, segredo S3 ou credenciais no Git, banco ou mensagens.
- O cliente Supabase mantém a sessão técnica em memória e renova o token pela biblioteca oficial; a identidade técnica não é a identidade dos usuários do CONFERE. A autorização de cada operador continua sendo verificada pelo servidor do CONFERE antes das operações.
- O adaptador Supabase permanece BLOQUEADO por padrão. Exige bucket, URL, chave publishable, e-mail, senha, UUID da identidade técnica e `CONFERE_SUPABASE_STORAGE_READY=true`.
- Não habilitar READY antes de configurar e revisar as políticas RLS e testar que a identidade técnica não consegue acessar outros buckets, diretórios ou operações.
- O uso é exclusivamente de homologação com arquivos sintéticos/sanitizados. Não enviar documentos reais de custodiados.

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
- `npm test`: testes de autenticação, autorização, senha diária, importação e armazenamento.
- `npm run check`: verificação sintática dos arquivos JavaScript.

## Próximas decisões

1. Criar uma identidade Auth controlada pelo responsável e reservada exclusivamente ao serviço de armazenamento; copiar seu UUID.
2. Substituir o marcador pelo UUID exato e aplicar somente as políticas RLS do arquivo `importacao/supabase-storage-policies.sql` no SQL Editor do projeto Supabase de homologação.
3. Configurar variáveis protegidas no serviço de homologação, sem ativar `CONFERE_SUPABASE_STORAGE_READY`.
4. Testar que a identidade técnica só consegue inserir, baixar e excluir PDFs dentro do bucket e prefixo autorizados; negar acesso a outros buckets, pastas e operações.
5. Executar os testes automatizados e teste ponta a ponta com arquivos sintéticos/sanitizados.
6. Aprovar formalmente prazo de guarda, descarte e auditoria; até lá, manter expurgo automático desativado.
7. Calibrar extração estruturada, staging e tela de revisão.
8. Revisar migrations antes de qualquer alteração no Neon de homologação.
9. Integrar ao sistema principal somente após autorização expressa.
