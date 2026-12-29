---
description: Redige um artigo com base nos resultados da pesquisa, com seções, equações e afirmações explícitas.
args: <tema>
section: Research Workflows
topLevelCli: true
---
Escreva um rascunho de artigo sobre $@

Crie um identificador curto para o tema (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens). Use o mesmo identificador em todos os arquivos desta execução.

## Requisitos

- Antes de escrever, esboce o título, as seções, as afirmações principais e as fontes. Inclua um registro das verificações de afirmações críticas, figuras e cálculos. Salve o esboço em `outputs/.plans/<slug>.md`. Resuma o esboço para o usuário e prossiga imediatamente. Só peça confirmação ou aguarde uma resposta se o usuário tiver solicitado a revisão do esboço.
- Quando já houver notas de pesquisa, use o subagente `writer` para redigir o texto. Em seguida, use o `verifier` para inserir citações e verificar as fontes.
- Inclua ao menos título, resumo, definição do problema, trabalhos relacionados, método ou síntese, evidências ou experimentos, limitações e conclusão.
- Use Markdown bem estruturado e LaTeX quando as equações ajudarem a compreensão.
- Siga as regras de procedência das instruções do sistema para todos os resultados, figuras, gráficos, imagens, tabelas, testes de desempenho e comparações quantitativas. Se faltarem evidências, indique a pendência ou proponha um plano experimental. Não apresente resultados sem respaldo.
- Use tabelas Markdown para comparações quantitativas e Mermaid para arquiteturas e fluxos de processamento. Crie gráficos apenas com dados respaldados pelas fontes e salve o script ao lado do rascunho. Registre a origem de cada figura ou tabela.
- Antes da entrega, confira se o texto faz afirmações mais fortes do que as evidências permitem. Marque resultados preliminares e remova números sem respaldo antes de encaminhar o texto ao verificador.
- Salve um único rascunho em `papers/<slug>.md`.
- Encerre com o apêndice `Fontes` e inclua links diretos para todas as referências primárias.
