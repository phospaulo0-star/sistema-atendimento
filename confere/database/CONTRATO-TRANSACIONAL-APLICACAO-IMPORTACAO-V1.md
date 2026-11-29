# CONFERE DOS PAVILHÕES — Contrato transacional de aplicação de importação (v1)

**Status:** especificação para implementação; não é migration nem código de produção.  
**Branch:** `feature/confere-pavilhoes`  
**Dependências:** migrations 001, 002, 005 e 006; fluxo de importação PDF v1; validação de PDF completo v1.  
**Objetivo:** definir uma única operação atômica para aplicar decisões aprovadas de um lote, atualizar a fotografia vigente da área e preservar histórico.

## 1. Regra central

A aplicação de um lote é uma única transação PostgreSQL. Ou todas as decisões aprovadas, os eventos de histórico, a auditoria, os marcadores de idempotência e a troca da fotografia vigente são confirmados juntos, ou nada disso é confirmado.

Não pode existir:
- lote marcado como aplicado com apenas parte das linhas aplicadas;
- fotografia vigente atualizada antes dos cadastros;
- cadastro alterado sem evento de histórico e auditoria;
- ausência aplicada automaticamente;
- lote conciliado contra uma fotografia que já deixou de ser vigente;
- aplicação de lote incompleto, cancelado, com falha ou ainda em revisão.

## 2. Pré-condições verificadas no servidor

Antes de abrir a transação, a API deve autenticar a sessão e validar a senha diária. Dentro da transação, deve revalidar tudo que possa mudar durante a operação:

1. O usuário está ativo.
2. O perfil é Responsável de área.
3. O usuário continua vinculado à área do lote.
4. O lote pertence à área solicitada.
5. O lote está em `AGUARDANDO_REVISAO` e teve completude confirmada.
6. O servidor carrega a validação técnica persistida do parser; ela corresponde ao SHA-256 do arquivo deste lote, tem quantidade de páginas igual à confirmada e registra `validacao_totais_aprovada = true`.
7. `pendencias_de_revisao` está presente e vazio; não há divergência estrutural, página sem texto útil, duplicidade ou linha inválida pendente.
8. Todas as páginas esperadas estão registradas e processadas; não há página pendente ou com falha.
9. O hash e a fotografia-base foram registrados no lote.
10. O lote foi conciliado contra a fotografia atualmente vigente daquela área.
11. Todas as linhas que exigem decisão estão resolvidas; não há homônimo ou divergência crítica pendente.
12. Toda decisão de exclusão lógica tem justificativa não vazia.
13. O identificador idempotente e o hash do payload foram recebidos e validados.

O ator, perfil, vínculo de área e instante da operação devem vir do servidor. Não aceitar essas informações como autoridade do navegador.

## 3. Ordem obrigatória de bloqueios

Usar transação com isolamento adequado e bloqueio pessimista por área. Ordem única para todas as rotas que alterem a fotografia:

1. Bloquear a linha da área com `SELECT ... FROM confere.areas WHERE id = $area_id FOR UPDATE`.
2. Bloquear o lote com `SELECT ... FROM confere.importacoes WHERE id = $batch_id FOR UPDATE`.
3. Verificar a sessão/perfil/vínculo e estado do lote.
4. Ler a fotografia vigente da área.
5. Comparar o ID da fotografia vigente com `importacoes.fotografia_base_id`.
6. Bloquear as linhas de staging que serão aplicadas em ordem determinística (por ID).
7. Bloquear os internos/localizações afetados em ordem determinística para reduzir deadlocks.
8. Validar novamente os valores atuais que serão alterados.
9. Aplicar as operações.
10. Atualizar a fotografia vigente e o estado do lote por último.
11. Confirmar a transação.

Todas as rotas que publicam uma nova fotografia precisam bloquear primeiro a mesma linha de `areas`. Não misturar ordem de bloqueios entre endpoints.

## 4. Verificação da fotografia-base (anti-lote-obsoleto)

A fotografia-base não é apenas uma referência histórica. Ela representa a versão exata contra a qual o Responsável tomou as decisões.

Regra:

- Se a área ainda não possui fotografia vigente, o lote só pode ser o primeiro lote inicial, com `fotografia_base_id IS NULL` e fluxo específico de inicialização aprovado.
- Se existe fotografia vigente, o lote deve apontar exatamente para ela.
- Se o ID atual for diferente do ID gravado no lote, abortar a transação com erro de conflito (HTTP 409 na API), sem modificar cadastro, histórico, fotografia ou estado do lote.
- A API deve exigir nova conciliação e revisão contra a fotografia mais recente.

Não basta verificar `fotografia_base_id` por FK: a FK garante a área, não a atualidade da fotografia.

## 5. Validação da completude antes de qualquer mutação operacional

A validação deve ocorrer antes de processar inclusões, alterações, mudanças de cela ou exclusões.

No mínimo:
- quantidade real de páginas do PDF registrada no lote;
- exatamente uma linha em `importacao_paginas` por página física;
- sequência física sem lacunas ou duplicações;
- todas as páginas em estado `PROCESSADA` ou `VAZIA_VALIDADA`;
- nenhuma página em `PENDENTE` ou `FALHA`;
- hash de cada página presente quando aplicável;
- contagem de linhas reconciliada com os dados extraídos;
- validação de paginação impressa quando o PDF a possuir;
- confirmação explícita de completude pelo operador;
- nenhum erro crítico de parser/OCR ou linha inválida não resolvida.

A tabela atual de páginas não registra, isoladamente, todos os metadados do PDF (por exemplo, total físico declarado pelo parser e confirmação do operador). A API deverá manter esses valores em metadados de lote validados ou será necessária migration adicional após revisão. Não inventar o total esperado quando o PDF não tiver paginação confiável.

**Falha em qualquer condição:** rejeitar a aplicação e manter a fotografia vigente e os dados ativos intactos.

O objeto `validacaoPdf` recebido pela função pura é uma projeção interna montada pela API a partir do resultado do parser e de metadados confiáveis persistidos. O parser atual expõe `hashArquivoSha256`, `quantidadePaginas`, `validacaoTotais.aprovado` e `pendenciasDeRevisao`; a API deve mapear explicitamente esses valores para o contrato interno (`hash_arquivo_sha256`, `quantidade_paginas`, `validacao_totais_aprovada`, `pendencias_de_revisao`). Não aceitar essa projeção do navegador. Ainda precisa ser definido, em revisão de schema, onde persistir o envelope mínimo de validação sem armazenar desnecessariamente o conteúdo integral extraído do PDF. Não presumir que a migration 005 ou 006 já criam essa estrutura.

## 6. Idempotência e repetição segura

A API deve aceitar um `operation_id` único por solicitação lógica e calcular um hash canônico do payload no servidor.

- Primeira chamada: registra a operação e processa.
- Repetição do mesmo `operation_id` e mesmo hash após commit: retorna o resultado original sem repetir efeitos.
- Mesmo `operation_id` com hash diferente: rejeitar como conflito e registrar evento de segurança.
- Falha/rollback antes do commit: não deixar operação marcada como concluída.
- Não gerar um novo `operation_id` automaticamente ao repetir a mesma requisição do cliente.

**Há dois níveis distintos de identificador, que não podem ser confundidos:**

- `importacao_operacoes.operation_id` (migration 006): identifica a solicitação lógica de aplicação do lote. É a chave idempotente enviada pelo cliente e validada pelo servidor; a tabela guarda também `importacao_id`, ator, hash canônico, estado e resultado.
- `importacao_linhas.operation_id` (migration 005): identifica a aplicação de uma única linha. A constraint `UNIQUE` dessa coluna impede reutilizar o mesmo UUID em várias linhas. O servidor deve gerar um UUID distinto por linha aplicada e gravá-lo também no evento correspondente de `historico_eventos.operation_id`, cuja coluna também é única. O `operation_id` do comando do lote deve ser preservado como correlação da operação em `auditoria.correlation_id` e no registro de `importacao_operacoes`.

Assim, um comando de lote pode aplicar muitas linhas sem violar a unicidade por linha nem perder a possibilidade de repetir com segurança o comando inteiro. Não reutilizar o UUID do comando como `importacao_linhas.operation_id` ou `historico_eventos.operation_id`.

## 7. Aplicação por tipo de decisão

Executar somente linhas aprovadas e ainda não aplicadas.

| Decisão | Operação exigida |
|---|---|
| INCLUIR | Criar `internos`, localização inicial e evento/auditoria |
| ATUALIZAR | Atualizar somente campos autorizados; registrar antes/depois |
| MOVER | Encerrar localização atual e abrir localização na cela aprovada; registrar antes/depois |
| EXCLUIR | Exclusão lógica; preservar cadastro, localizações e histórico; motivo obrigatório |
| VINCULAR | Associar linha ao UUID escolhido após decisão humana; não criar duplicata |
| IGNORAR | Registrar decisão e motivo quando necessário; não alterar cadastro/localização |

`POSSIVEL_AUSENCIA` não é uma decisão automática. Só pode ser convertida em exclusão lógica por decisão humana explícita do Responsável, com motivo obrigatório. Se a decisão permanecer pendente, o lote não pode ser aplicado.

A aplicação deve verificar que o interno ainda está na situação/cela esperada pela revisão. Se mudou depois da conciliação, abortar ou devolver a linha para revisão, sem sobrescrever a movimentação mais recente.

## 8. Histórico e auditoria dentro da mesma transação

Para cada mutação operacional, inserir:
- evento em `historico_eventos`;
- registro em `auditoria`;
- ator autenticado;
- área;
- instante do servidor;
- tipo de evento;
- referência ao lote e à linha;
- motivo;
- valores anteriores e novos, sem incluir senhas, tokens ou segredos;
- `operation_id` estável.

Se qualquer inserção de histórico/auditoria falhar, a transação inteira deve sofrer rollback.

## 9. Publicação da nova fotografia

A nova fotografia representa o conjunto validado e efetivamente aplicado, não apenas o PDF recebido.

Dentro da mesma transação, depois de aplicar todas as decisões:
1. Confirmar que todas as linhas obrigatórias estão aplicadas ou explicitamente ignoradas/rejeitadas conforme regra aprovada.
2. Marcar fotografia anterior como `vigente = false` (se existir).
3. Criar fotografia nova vinculada ao lote, com contagens e hash do conjunto.
4. Atualizar status do lote para `APLICADA` e `aplicado_em`.
5. Inserir evento de auditoria da publicação da fotografia.
6. Commit.

O índice único parcial `uq_fotografia_vigente_por_area` é uma última barreira contra duas fotografias vigentes. Ele não substitui o bloqueio da área nem garante, sozinho, que a fotografia nova corresponda a um lote completo.

Se a criação da nova fotografia falhar, o rollback deve restaurar a fotografia anterior como vigente e desfazer todas as alterações operacionais do lote.

## 10. Pseudocódigo de referência (não executável)

```text
applyApprovedImport(session, batchId, operationId, payload):
    actor = authenticate(session)
    assertDailyPassword(actor)

    payloadHash = canonicalHash(payload)

    BEGIN TRANSACTION

    lockArea(batch.area_id)
    lockBatch(batchId)

    priorOperation = findOperation(operationId)
    if priorOperation exists:
        if priorOperation.payloadHash != payloadHash:
            ROLLBACK; return conflict
        if priorOperation.status == COMPLETED:
            COMMIT; return priorOperation.result

    assert actor active
    assert actor role == RESPONSAVEL_AREA
    assert actor linked to batch.area_id
    assert batch.status == AGUARDANDO_REVISAO
    assert batch completeness confirmed
    assert persisted parser validation matches batch file hash
    assert parser totals approved and no review pendencies
    assert every expected page processed
    assert no unresolved blocking line
    assert exclusion decisions have reasons

    currentPhoto = lockCurrentPhoto(batch.area_id)
    assert currentPhoto.id == batch.fotografia_base_id
        else ROLLBACK; return stale-base conflict

    lockAffectedLinesAndInternalsInStableOrder()
    revalidateCurrentInternLocations()

    register operation as PROCESSING

    for each approved line in stable order:
        apply one approved decision
        write history event
        write audit event
        mark line applied with operation id

    assert all required lines resolved

    set old current photo to not current
    insert new current photo for this batch
    set batch status = APLICADA
    set batch applied timestamp
    mark operation COMPLETED with response

    COMMIT
    return response
```

A implementação deve usar parâmetros SQL, não concatenar valores do usuário. A autenticação e autorização continuam sendo verificadas no backend; não confiar apenas em constraints do banco.

## 11. Matriz de testes para a implementação

| ID | Cenário | Resultado obrigatório |
|---|---|---|
| TX-01 | Lote completo, fotografia-base atual, todas decisões válidas | Commit integral |
| TX-02 | Lote sem páginas ou com uma página pendente | Bloquear antes de qualquer mutação |
| TX-03 | Uma página com falha | Bloquear; sem ausência |
| TX-04 | Fotografia-base diferente da vigente | Conflito 409; sem mutação |
| TX-05 | Outro lote publica fotografia enquanto este aguarda | Este lote bloqueia ao revalidar base |
| TX-06 | Duas aplicações simultâneas na mesma área | Serialização pelo lock da área |
| TX-07 | Duas chamadas simultâneas do mesmo operation_id | Uma execução; outra retorna mesmo resultado |
| TX-08 | Mesmo operation_id com payload diferente | Rejeitar |
| TX-09 | Falha após primeira de várias linhas | Rollback de todas |
| TX-10 | Falha ao inserir auditoria | Rollback de todas |
| TX-11 | Falha ao inserir fotografia nova | Rollback e fotografia anterior continua vigente |
| TX-12 | Linha de ausência sem decisão humana | Bloquear lote |
| TX-13 | Exclusão sem motivo | Bloquear lote |
| TX-14 | Interno mudou de cela depois da conciliação | Bloquear/revisar; não sobrescrever |
| TX-15 | Responsável sem vínculo com a área | Negar, mesmo com ID de lote conhecido |
| TX-16 | Chefe/Auxiliar tenta aplicar sem permissão formal | Negar por padrão |
| TX-17 | Administrador tenta aplicar sem permissão formal | Negar por padrão |
| TX-18 | Requisição repetida após commit | Retornar resultado original sem duplicar eventos |
| TX-19 | Lote cancelado | Bloquear |
| TX-20 | Lote incompleto tenta publicar fotografia | Bloquear |

## 12. Limitações conhecidas do modelo atual

Antes de implementar, revisar estes pontos:
- A tabela `importacoes` não tem ainda um campo formal de confirmação humana de completude e seu ator/horário.
- O estado atual de lote não contém todos os estados do fluxo especificado (por exemplo, `VALIDANDO`, `INCOMPLETA`, `AGUARDANDO_CONFIRMACAO_COMPLETUDE`); uma migration pode ser necessária.
- A migration 005 cria rastreabilidade de páginas, mas não cria função de validação de completude nem serviço de aplicação. A pré-validação pura exige que a API carregue do banco o resultado técnico persistido do parser, com hash correspondente, totais aprovados e lista de pendências vazia.
- A migration 006 formaliza a idempotência do comando do lote em `importacao_operacoes`; a migration 005 mantém `importacao_linhas.operation_id` como identificador único por linha. A API precisa manter os dois níveis separados.
- A matriz de permissão ainda não autoriza Chefe, Auxiliar ou Administrador a aprovar/aplicar por presunção.
- A estratégia de armazenamento e retenção do PDF original permanece pendente.

## 13. Limite desta entrega

Este documento não altera o schema, não cria funções SQL e não implementa endpoints. É o contrato técnico para orientar a implementação segura na API e os testes de integração. Qualquer migration futura será validada primeiro em branch temporária do Neon; a branch permanente `confere-dev` não será alterada sem aprovação específica.
