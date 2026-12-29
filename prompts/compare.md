---
description: Compara as fontes em uma matriz de consensos, divergências e graus de confiança.
args: <tema>
section: Research Workflows
topLevelCli: true
---
Compare as fontes sobre $@

Crie um identificador curto para o tema (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens). Use o mesmo identificador em todos os arquivos desta execução.

## Requisitos

- Antes de começar, indique quais fontes e dimensões comparar e qual será a estrutura do resultado. Salve o plano em `outputs/.plans/<slug>.md`. Resuma o plano para o usuário e prossiga imediatamente. Só aguarde confirmação se o usuário tiver solicitado a revisão prévia do plano.
- Quando houver muitas fontes, use o subagente `researcher` para reunir o material. Use o `verifier` para conferir as fontes e inserir citações na matriz final.
- Crie uma matriz com a fonte, a afirmação principal, o tipo de evidência, as ressalvas e o grau de confiança.
- Use uma tabela Markdown para métricas quantitativas e Mermaid para comparar métodos ou arquiteturas quando as fontes sustentarem a estrutura.
- Diferencie consenso, divergência e incerteza.
- Salve uma única comparação em `outputs/<slug>-comparison.md`.
- Encerre com a seção `Fontes` e inclua links diretos para todas as fontes usadas.
