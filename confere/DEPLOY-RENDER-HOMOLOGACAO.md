# Homologação exclusiva do CONFERE no Render

**Status:** plano de configuração. Nenhum serviço foi criado ou publicado por este documento.

## Objetivo

Hospedar somente `confere/server.js` em um serviço web separado, usando a branch Git `feature/confere-pavilhoes` e o Neon dedicado `confere-pavilhoes-dev` / `confere-dev`.

Não conectar este serviço ao Render do Sistema Atendimento atual. Não configurar o deploy a partir de `main`.

## Configuração do serviço

| Campo | Valor |
|---|---|
| Nome sugerido | `confere-pavilhoes-homologacao` |
| Repositório | `phospaulo0-star/sistema-atendimento` |
| Branch | `feature/confere-pavilhoes` |
| Root Directory | raiz do repositório |
| Runtime | Node |
| Build Command | `npm install` |
| Start Command | `npm run confere:start` |
| Health Check Path | `/health` |
| Auto-Deploy | desativado durante a configuração inicial; habilitar somente após validar o primeiro deploy e aprovar o fluxo |

O serviço utiliza o `package.json` da raiz, mas inicia exclusivamente `confere/server.js`. O servidor principal `servidor.js` não é iniciado.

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

## Limites desta etapa

Este arquivo não cria o serviço, não publica código, não configura variáveis, não cria o primeiro administrador e não ativa deploy automático. Essas ações dependem da conexão ao Render e da revisão do usuário. Nenhum dado de internos deve ser usado na homologação inicial.
