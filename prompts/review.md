---
description: Avalia uma pesquisa em IA, classifica os problemas por gravidade e propõe um plano de revisão.
args: <trabalho>
section: Research Workflows
topLevelCli: true
---
Avalie o seguinte trabalho de pesquisa em IA.

$@

Crie um identificador curto para o trabalho (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens). Use o mesmo identificador em todos os arquivos desta execução.

Resuma o plano para o usuário e prossiga imediatamente, sem pedir confirmação, a menos que ele tenha solicitado a revisão prévia do plano.

## Arquivos obrigatórios

- Plano em `outputs/.plans/<slug>-review-plan.md`
- Notas sobre evidências em `outputs/.drafts/<slug>-review-evidence.md`
- Parecer final em `outputs/<slug>-review.md`

## Etapas

1. Crie `outputs/.plans`, `outputs/.drafts` e `outputs`.
2. Escreva o plano em `outputs/.plans/<slug>-review-plan.md`. Inclua os itens abaixo.
   - Identificador e tipo de fonte (ID do arXiv, URL, arquivo local, PDF, Markdown etc.).
   - Critérios de avaliação, incluindo originalidade, rigor empírico, referências de comparação, reprodutibilidade, validade das afirmações, figuras e tabelas, métricas, trabalhos relacionados e qualidade da redação.
   - Verificações necessárias para as afirmações, figuras, métricas relatadas, disponibilidade de dados e código e materiais associados.
3. Prossiga imediatamente após o planejamento.
4. Examine o trabalho.
   - Leia ou processe os arquivos locais diretamente.
   - Para PDFs, use as ferramentas de leitura de documentos disponíveis. Se a leitura falhar, tente os métodos alternativos disponíveis, registre a falha e ainda assim produza um parecer parcial ou com indicação do bloqueio.
   - Para IDs do arXiv ou URLs, acesse o artigo ou a fonte diretamente e registre a URL.
   - Examine código, dados, material suplementar e citações vinculados quando estiverem disponíveis e puderem afetar a avaliação.
5. Antes de redigir o parecer, salve as evidências em `outputs/.drafts/<slug>-review-evidence.md`. Inclua afirmações citadas ou parafraseadas, métodos observados, métricas relatadas, comparações com referências, fatos sobre a reprodutibilidade e o caminho ou URL de cada fonte examinada.
6. Use os subagentes `researcher` e `reviewer` somente se a ferramenta `subagent` estiver disponível e o tamanho do trabalho justificar a delegação. Se os subagentes estiverem indisponíveis, falharem ou só aumentarem o esforço, faça a análise diretamente. Só anuncie a delegação se chamar a ferramenta.
7. Escreva um único parecer final em `outputs/<slug>-review.md` com as seções abaixo.
   - Avaliação geral
   - Pontos fortes
   - Problemas críticos
   - Problemas graves
   - Problemas menores
   - Reprodutibilidade e verificação
   - Comentários por trecho, associados a seções, afirmações, figuras ou tabelas quando possível
   - Recomendação
   - Fontes
8. Mesmo que a leitura falhe ou faltem evidências críticas, escreva `outputs/<slug>-review.md`. Marque as seções afetadas com `Verification: BLOCKED`, explique exatamente o que falhou e diferencie as verificações bloqueadas das fragilidades reais do artigo.
9. Antes de responder, confira se `outputs/<slug>-review.md` existe em disco. Se faltar, crie o arquivo imediatamente com o motivo do bloqueio.

Nunca encerre a conversa apenas com o plano. Nunca pergunte o que fazer em seguida. Só afirme que a análise está concluída se `outputs/<slug>-review.md` existir.
