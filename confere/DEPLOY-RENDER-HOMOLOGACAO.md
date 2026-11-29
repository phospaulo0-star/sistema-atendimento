# Homologação exclusiva do CONFERE no Render

**Status em 28/11/2026:** serviço exclusivo criado e primeiro deploy concluído como `live`. O auto-deploy continua desligado. A aplicação ainda está em homologação técnica e não deve receber dados reais.

## Objetivo

Hospedar somente `confere/server.js` em um serviço web separado, usando a branch Git `feature/confere-pavilhoes` e o Neon dedicado `confere-pavilhoes-dev` / `confere-dev`.

Não conectar este serviço ao Render do Sistema Atendimento atual. Não configurar o deploy a partir de `main`.

## Configuração do serviço

| Campo | Valor |
|---|---|
| Nome | `confere-pavilhoes-homologacao` |
| Repositório | `phospaulo0-star/sistema-atendimento` |
| Branch | `feature/confere-pavilhoes` |
| Root Directory | raiz do repositório |
| Runtime | Node |
| Build Command | `npm install --prefix confere --omit=dev` |
| Start Command | `node confere/server.js` |
| Health check | HTTP `/health` (configurado no Render) |
| Auto-Deploy | `Off` (mantido desligado para exigir publicação manual) |

O serviço instala as dependências exclusivas de `confere/package.json` e inicia exclusivamente `confere/server.js`. O servidor principal `servidor.js` e as dependências do pacote raiz não são iniciados/instalados por este comando.

## Variáveis de ambiente

Configurar no painel protegido do serviço, nunca no Git ou em mensagens:

| Variável | Valor / origem |
|---|---|
| `NODE_ENV` | `production` |
| `CONFERE_DB_ENV` | `development` (o pool atual só permite `development` ou `test`) |
| `CONFERE_DB_ALLOWED_HOST` | hostname exato do endpoint Neon dedicado `confere-dev` |
| `CONFERE_DATABASE_URL` | URL PostgreSQL do Neon dedicado, com SSL |
| `CONFERE_APP_ORIGIN` | origem HTTPS exata atribuída ao novo serviço Render |
| `CONFERE_RATE_LIMIT_SECRET` | segredo aleatório com pelo menos 32 caracteres |
| `PORT` | fornecida pelo Render; o servidor já lê `PORT` como fallback |

**Não configurar** `DATABASE_URL` do Sistema Atendimento no serviço CONFERE. Não reutilizar hostname, URL ou credenciais do banco principal. O pool rejeita hostname diferente do permitido e rejeita o mesmo hostname do banco principal quando `DATABASE_URL` está presente.

A conexão da aplicação utiliza a role `confere_app` do Neon, limitada ao schema `confere`. Ela não é superusuário nem pode criar objetos no schema. Tem leitura, inclusão e atualização nas 25 tabelas atuais; a permissão de exclusão física foi revogada, inclusive por padrão para novas tabelas criadas pelo proprietário do schema. A única exceção é `confere.tentativas_login`, onde DELETE é necessário para limpar tentativas de autenticação expiradas. Nenhuma tabela operacional permite exclusão física.

## Provisionamento inicial do administrador

Somente depois de o serviço estar configurado e o health check responder:

1. Definir temporariamente no painel protegido `CONFERE_BOOTSTRAP_LOGIN`, `CONFERE_BOOTSTRAP_NOME` e `CONFERE_BOOTSTRAP_SENHA`.
2. Usar senha forte, exclusiva, com pelo menos 12 caracteres. Nunca enviar a senha pelo chat, commit, log ou terminal compartilhado.
3. Executar uma única vez o comando `npm run confere:bootstrap-admin` no Shell do serviço.
4. Confirmar que o comando informou a criação do primeiro administrador.
5. Remover imediatamente as três variáveis de bootstrap.
6. Confirmar no Neon que existe exatamente o usuário administrador esperado, sem consultar ou exibir o hash.
7. Entrar pela interface HTTPS, validar login e logout, e então criar os demais usuários pela administração.

O script bloqueia a criação se já houver qualquer usuário. Não executar novamente após o primeiro cadastro.

## Critérios de aceite da homologação

- `/health` responde JSON com `ok: true` e `modulo: CONFERE`.
- O endereço HTTPS é exclusivo do CONFERE.
- Login, restauração da sessão, senha diária e logout são testados.
- Senha diária não é confundida com senha pessoal.
- Nenhuma operação do domínio é liberada enquanto não houver endpoints protegidos por autorização e validação da senha diária.
- O serviço não tem conexão com o banco principal nem com o serviço Render principal.

## Estado do deploy atualizado (28/11/2026)

- Serviço Render: `confere-pavilhoes-homologacao`
- URL: https://confere-pavilhoes-homologacao.onrender.com
- Branch: `feature/confere-pavilhoes`
- Blueprint: `CONFERE - Homologação` (`exs-dc5iu5gu01pc738u327g`), sincronização manual e auto-sync desligado.
- Deploy atualizado: `dep-dc5ivr15efls73fnflc0`, status final `live`.
- Commit do Blueprint: `2b23054ae4ed619fb686cfbafebf058e374d9a18`.
- Build isolado: `npm install --prefix confere --omit=dev`; Render informou `found 0 vulnerabilities`.
- Inicialização: `node confere/server.js`; logs confirmaram `CONFERE isolado ouvindo na porta 10000`.
- Health check HTTP configurado em `/health`.
- Conta de administrador: ainda não criada.
- Nenhum dado real foi carregado.

O serviço permanece em homologação técnica. A auditoria das dependências isoladas está sem alertas e o deploy está `live`, mas ainda é necessário testar a rota `/health` por HTTP externo, login/sessão/senha diária e provisionar o administrador com segurança. Não usar com dados reais ainda.


## Armazenamento privado S3 — preparado, ainda bloqueado

O código contém adaptador S3 compatível, mas o serviço NÃO deve receber PDFs enquanto o provedor e o bucket não forem aprovados e configurados. O serviço Render permanece Free e sem disco persistente; não habilitar armazenamento local no filesystem efêmero.

Configuração esperada no painel protegido do Render, somente após aprovação:
- `CONFERE_PDF_STORAGE=s3`
- `CONFERE_PDF_S3_BUCKET`: nome do bucket privado
- `CONFERE_PDF_S3_REGION=sa-east-1`
- `CONFERE_PDF_S3_PREFIX=confere-pdfs`
- `CONFERE_PDF_S3_ENDPOINT`: somente para endpoint compatível customizado, sempre HTTPS
- `CONFERE_PDF_S3_FORCE_PATH_STYLE=false` (alterar somente se o provedor exigir)
- Autenticação preferencial: Render OIDC para AWS, com `AWS_ROLE_ARN` e credenciais temporárias gerenciadas pelo Render. Requer workspace Pro ou superior; confirmar o plano do workspace antes de planejar esta opção.
- Alternativa se OIDC não estiver disponível: credencial IAM dedicada com acesso mínimo, inserida somente como variável secreta protegida no Render, com rotação documentada. Nunca salvar no Git, Postgres ou logs.
- Política de permissões da identidade da aplicação: permitir somente `s3:PutObject`, `s3:GetObject` e `s3:DeleteObject` em `arn:aws:s3:::NOME_DO_BUCKET/confere-pdfs/*`. Não conceder `s3:ListAllMyBuckets`, administração IAM, alteração de políticas ou acesso a outros buckets.
- `CONFERE_PDF_S3_READY=true`: último passo manual, depois de validar todos os itens abaixo

Checklist obrigatório antes de definir READY:
1. Bucket criado em São Paulo (`sa-east-1`) e sem acesso público.
2. Block Public Access ativado em todas as opções e política de bucket restringindo leitura/escrita à identidade do serviço.
3. Criptografia em repouso habilitada; o adaptador também solicita SSE-S3 (`AES256`) em cada upload.
4. Até aprovação formal da política institucional de guarda, NÃO configurar lifecycle com expiração de objetos ou versões não correntes. Manter o expurgo automático desativado; qualquer descarte futuro deverá seguir prazo aprovado, autorização e auditoria.
5. Identidade da aplicação validada: preferir OIDC gerenciado pelo Render se o workspace tiver Pro ou superior; caso contrário, usar credencial IAM dedicada e protegida no Render, com rotação definida. A política deve limitar Put/Get/Delete ao prefixo `confere-pdfs/*`, sem permissões administrativas.
6. Auditoria/logs do provedor revisados e sem registrar conteúdo ou credenciais.
7. Testes sintéticos de upload, leitura, hash e exclusão concluídos antes de qualquer PDF real.

Enquanto qualquer item estiver pendente, deixar `CONFERE_PDF_S3_READY` ausente. Nesse estado, a aplicação retorna 503 para upload e validação, sem aceitar arquivo. Não inserir credenciais ou PDFs reais nesta etapa.


## Supabase Storage — adaptador preparado, ainda bloqueado

O projeto de homologação Supabase foi criado separadamente em São Paulo (`sa-east-1`), com organização Free e bucket privado `confere-pdfs-testes`. O bucket tem limite de 25 MB e MIME `application/pdf`; não possui acesso público. O plano Free apresenta limite global de 50 MB por arquivo, mas o bucket impõe o limite mais restritivo de 25 MB.

O código agora contém um adaptador baseado em `@supabase/supabase-js`, com chave publishable/anon e identidade Auth técnica exclusiva. Ele não utiliza `service_role`, chaves secretas S3 ou o banco de dados Supabase para dados operacionais do CONFERE.

Variáveis previstas (não configurar ainda):
- `CONFERE_PDF_STORAGE=supabase`
- `CONFERE_SUPABASE_URL`
- `CONFERE_SUPABASE_PUBLISHABLE_KEY`
- `CONFERE_SUPABASE_STORAGE_EMAIL`
- `CONFERE_SUPABASE_STORAGE_PASSWORD`
- `CONFERE_SUPABASE_STORAGE_USER_ID` — UUID exato da identidade Auth autorizada nas políticas RLS
- `CONFERE_SUPABASE_STORAGE_BUCKET=confere-pdfs-testes`
- `CONFERE_SUPABASE_STORAGE_PREFIX=confere-pdfs`
- `CONFERE_SUPABASE_STORAGE_READY=true` — último passo, ainda bloqueado.

Antes de qualquer configuração:
1. Criar uma identidade Auth controlada pelo responsável e reservada exclusivamente ao serviço de armazenamento.
2. Copiar o UUID dessa identidade, substituir o marcador no arquivo `confere/importacao/supabase-storage-policies.sql` e aplicar as políticas no SQL Editor do Supabase. Elas limitam INSERT, SELECT e DELETE a esse UUID, bucket e prefixo; não concedem UPDATE nem acesso a outros buckets/pastas. Como SELECT é necessário para baixar, a listagem de metadados dentro do prefixo autorizado também fica possível.
3. Configurar `CONFERE_SUPABASE_STORAGE_USER_ID` com o mesmo UUID usado nas políticas; o adaptador confere o UID retornado pelo Auth em cada operação.
4. Confirmar que a chave publishable/anon é usada e nunca a chave `service_role` ou as chaves S3 de acesso amplo.
5. Testar isolamento com arquivos sintéticos e confirmar negativas fora do bucket/prefixo.

Não definir `CONFERE_SUPABASE_STORAGE_READY=true`, não configurar variáveis no Render, não fazer deploy e não carregar PDFs reais nesta fase. O serviço Render permanece Free, com deploy manual e sem armazenamento persistente local.
