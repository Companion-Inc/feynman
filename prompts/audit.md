---
description: Compara o artigo com o código público e identifica divergências, omissões e riscos à reprodução.
args: <artigo>
section: Research Workflows
topLevelCli: true
---
Audite o artigo e o código de $@

Crie um identificador curto para a auditoria (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens). Use o mesmo identificador em todos os arquivos desta execução.

## Requisitos

- Antes de começar, indique o artigo, o repositório e as afirmações a verificar. Salve o plano em `outputs/.plans/<slug>.md`. Resuma o plano para o usuário e prossiga imediatamente. Só aguarde confirmação se o usuário tiver solicitado a revisão prévia do plano.
- Em auditorias complexas, use o subagente `researcher` para coletar evidências e o `verifier` para conferir as fontes e inserir citações no texto.
- Compare os métodos, as configurações padrão, as métricas e o tratamento dos dados descritos no artigo com o código real.
- Aponte trechos de código ausentes, divergências, padrões ambíguos e riscos para a reprodução.
- Salve um único relatório de auditoria em `outputs/<slug>-audit.md`.
- Encerre com a seção `Fontes` e inclua os links para o artigo e o repositório.
