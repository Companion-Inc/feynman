---
description: Investiga um tema a fundo e produz um relatório com citações e registro das fontes.
args: <tema>
section: Research Workflows
topLevelCli: true
---
Faça uma pesquisa aprofundada sobre $@

## Arquivos obrigatórios

Crie um identificador curto para o tema (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens).

Cada execução deve deixar os arquivos abaixo em disco.

- `outputs/.plans/<slug>.md`
- `outputs/.drafts/<slug>-draft.md`
- `outputs/.drafts/<slug>-cited.md`
- `outputs/<slug>.md` ou `papers/<slug>.md`
- `outputs/<slug>.provenance.md` ou `papers/<slug>.provenance.md`

Só crie rascunhos, documentos finais e registros de procedência na etapa correspondente. Se algum recurso falhar, prossiga com os demais e ainda assim salve o resultado parcial ou bloqueado e o registro de procedência. Nunca encerre apenas com uma explicação ou resposta na conversa. Use `Verification: BLOCKED` quando for impossível concluir a verificação.

## 1. Plano

Crie `outputs/.plans/<slug>.md` imediatamente. Inclua os itens abaixo.

- Perguntas principais
- Evidências necessárias
- Decisão sobre a escala da pesquisa
- Registro de tarefas
- Registro de verificações
- Registro de decisões

Decida a escala antes de distribuir as responsabilidades no plano. Para uma explicação específica do tipo “o que é X”, registre apenas tarefas de busca direta a cargo do agente principal, sem atribuí-las a subagentes de pesquisa.

Depois de escrever o plano, resuma-o em poucas linhas e prossiga imediatamente no mesmo turno com a próxima chamada de ferramenta. Nunca encerre o turno apenas anunciando o próximo passo. Só aguarde confirmação se o usuário tiver solicitado a revisão prévia do plano. Nesse caso, pergunte `Posso seguir com este plano de pesquisa? Responda "sim" para continuar ou indique o que deseja mudar.` Se houver alterações, atualize `outputs/.plans/<slug>.md` antes de perguntar de novo.

## 2. Escala

Use busca direta para um fato isolado, uma pergunta específica (inclusive explicações do tipo “o que é X”) ou uma tarefa que possa resolver com 3 a 10 chamadas de ferramentas.

Para explicar “o que é X”, nunca acione subagentes de pesquisa, a menos que o usuário peça explicitamente uma cobertura abrangente, um panorama atual, testes de desempenho ou implantação em produção. Evite transformar uma explicação simples em um levantamento com vários agentes.

Use subagentes apenas quando dividir o trabalho ajudar claramente.

- Comparação direta de 2 a 3 itens — 2 subagentes `researcher`
- Levantamento amplo ou tema com várias dimensões — 3 a 4 subagentes `researcher`
- Pesquisa complexa que envolva várias áreas — 4 a 6 subagentes `researcher`

## 3. Coleta de evidências

Prefira resumos, páginas HTML, documentação oficial e metadados dos artigos. Leia na íntegra apenas os poucos textos dos quais dependem as conclusões.

### Busca direta

- Dispense os subagentes de pesquisa.
- Pesquise e consulte as fontes diretamente.
- Antes da redação, faça pelo menos três consultas distintas, variando os termos e os ângulos. Aborde definição e história, mecanismo ou fórmula e, quando pertinente, uso atual ou comparação.
- Registre os termos exatos das buscas e as notas em `outputs/.drafts/<slug>-research-direct.md`.
- Prossiga para a síntese.

### Pesquisa com subagentes

- Primeiro, escreva instruções para cada pesquisador em um arquivo como `outputs/.plans/<slug>-T1.md`.
- Use JSON curto e válido nas chamadas de `subagent` e `subagent_workflow`. Evite inserir instruções de vários parágrafos no JSON.
- Use apenas chaves aceitas por `subagent` e `subagent_workflow`. Não acrescente chaves de nível superior como `artifacts`. Coloque opções de inicialização pouco usadas em `options`.
- Para coletar evidências em paralelo, use a ferramenta de escrita para salvar em `outputs/.plans/<slug>-workflow.js` um script que retorne `await runs.all(...)`. Somente após a gravação bem-sucedida, em uma chamada posterior e nunca em paralelo com a escrita, acione `subagent_workflow` com `file: "./outputs/.plans/<slug>-workflow.js"`, `async: true` e `options: { globalConcurrencyLimit: 4 }`. Cada item precisa de uma `key` exclusiva e estável, do `agent` e de uma `task` curta que indique o caminho de saída. Omita `output` dos itens. Nunca envie o texto do script dentro da chamada.
- Leia a lista ordenada de resultados e registre o `ok`, o erro e os caminhos de saída de cada subagente. `runs.all` coleta as falhas comuns dos subagentes, mas falhas de validação ou infraestrutura ainda podem interromper o fluxo. Confira se cada arquivo existe.
- Prefira orientações amplas como “pesquise em artigos e na web”. Se a leitura do PDF ou a obtenção do artigo falhar, o pesquisador deve prosseguir com metadados, resumos e fontes da web e registrar o bloqueio da leitura do PDF.

Exemplo de conteúdo de `outputs/.plans/<slug>-workflow.js`

```js
return await runs.all([
  { key: "web", agent: "researcher", task: "Leia outputs/.plans/<slug>-T1.md e escreva outputs/.drafts/<slug>-research-web.md." },
  { key: "papers", agent: "researcher", task: "Leia outputs/.plans/<slug>-T2.md e escreva outputs/.drafts/<slug>-research-papers.md." },
]);
```

Chamada de `subagent_workflow`

```json
{ "file": "./outputs/.plans/<slug>-workflow.js", "async": true, "options": { "globalConcurrencyLimit": 4 } }
```

Prossiga com tarefas independentes após o início da execução e leia os resultados concluídos antes da síntese. Cada subagente escreve no caminho especificado na tarefa, relativo à área de trabalho. Confira os arquivos em disco e use a referência devolvida se algum faltar. Após a coleta, atualize os registros de tarefas e verificações do plano. Se a pesquisa falhou, registre a falha exata e prossiga com um rascunho parcial ou com indicação do bloqueio.

## 4. Rascunho

Redija o relatório sem delegar a síntese.

Salve em `outputs/.drafts/<slug>-draft.md`.

Inclua o resumo executivo, os resultados organizados por pergunta ou tema, as ressalvas e divergências apoiadas em evidências e as questões em aberto. Nunca invente fontes, resultados, figuras, testes de desempenho, imagens, gráficos ou tabelas.

Antes de inserir as citações, revise o rascunho.

- Vincule cada afirmação crítica, número, figura, tabela ou teste a uma URL, nota de pesquisa, caminho de arquivo bruto ou saída de comando ou script.
- Remova ou atenue as afirmações sem respaldo.
- Identifique as inferências.

## 5. Citações

Se optou pela busca direta, faça as citações sem acionar o subagente `verifier`. Verifique os links acessíveis de páginas HTML e documentos com as ferramentas disponíveis de consulta e busca. Copie ou reescreva `outputs/.drafts/<slug>-draft.md` em `outputs/.drafts/<slug>-cited.md` com citações no texto e a seção Fontes.

Se usou subagentes de pesquisa, assim que o rascunho existir, acione o agente `verifier`. Essa etapa é obrigatória e deve terminar antes de qualquer revisão. Nunca execute `verifier` e `reviewer` em paralelo na mesma chamada de `subagent`.

Use este formato.

```json
{
  "agent": "verifier",
  "async": true,
  "task": "Insira citações ao longo de outputs/.drafts/<slug>-draft.md com base nos arquivos da pesquisa. Verifique cada URL. Salve o relatório completo com citações em outputs/.drafts/<slug>-cited.md.",
  "output": "outputs/.drafts/<slug>-cited.md"
}
```

Aguarde o resultado final do verificador antes da revisão. O aviso de início assíncrono é insuficiente. Confira se `outputs/.drafts/<slug>-cited.md` existe em disco. Se faltar, use a referência devolvida para localizar o arquivo com citações e copiá-lo para esse caminho.

## 6. Revisão

Se optou pela busca direta, revise o rascunho com citações sem acionar o subagente `reviewer`. Escreva em `outputs/.drafts/<slug>-verification.md` os problemas classificados como FATAL, MAJOR ou MINOR e as verificações efetuadas. Corrija os problemas FATAL antes da entrega.

Se usou subagentes de pesquisa, acione o agente `reviewer` para revisar `outputs/.drafts/<slug>-cited.md` somente quando o arquivo existir.

Use este formato.

```json
{
  "agent": "reviewer",
  "async": true,
  "task": "Verifique outputs/.drafts/<slug>-cited.md. Identifique afirmações sem respaldo, lacunas lógicas, afirmações críticas com uma única fonte e excesso de confiança. Limite-se à verificação, sem fazer revisão por pares.",
  "output": "outputs/.drafts/<slug>-verification.md"
}
```

Leia o resultado da revisão e localize o arquivo devolvido antes de prosseguir. Corrija os problemas FATAL antes da entrega e, se houver algum, faça mais uma revisão. Registre os problemas MAJOR em Questões em aberto e aceite os MINOR.

Ao aplicar as correções, evite uma única chamada enorme de `edit` com muitas substituições. Faça alterações pontuais apenas para uma a três correções simples. Para reescrever seções ou tabelas ou fazer mais de três correções substanciais, leia o rascunho com citações e grave o arquivo completo corrigido em `outputs/.drafts/<slug>-revised.md`.

Use como versão final `outputs/.drafts/<slug>-revised.md` se existir ou, na ausência dele, `outputs/.drafts/<slug>-cited.md`.

## 7. Entrega

Copie a versão final para `papers/<slug>.md` no caso de rascunhos de artigos ou para `outputs/<slug>.md` nos demais casos.

Registre a procedência ao lado do arquivo em `<slug>.provenance.md`.

```markdown
# Procedência de [tema]

- **Data** — [data]
- **Rodadas** — [número de rodadas de pesquisa]
- **Fontes consultadas** — [quantidade ou lista]
- **Fontes aceitas** — [quantidade ou lista]
- **Fontes rejeitadas** — [inacessíveis, impossíveis de verificar ou removidas]
- **Verification:** [PASS / PASS WITH NOTES / BLOCKED]
- **Plano** — outputs/.plans/<slug>.md
- **Arquivos da pesquisa** — [arquivos usados]
```

Antes de responder, confirme em disco a existência de todos os arquivos obrigatórios. Se a verificação estiver incompleta, use `Verification: BLOCKED` ou `PASS WITH NOTES` e liste as verificações pendentes.

Responda de forma breve, com links para o arquivo final e o registro de procedência. Indique as verificações bloqueadas.
