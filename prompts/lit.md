---
description: Revisa a literatura de um tema, laboratório, pesquisador responsável ou autor com base em fontes primárias.
args: <tema-laboratório-ou-autor>
section: Research Workflows
topLevelCli: true
---
Faça uma revisão da literatura sobre o tema, laboratório, pesquisador responsável ou autor indicado em $@

Crie um identificador curto para o tema (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens). Use o mesmo identificador em todos os arquivos desta execução.

## Etapas

1. **Plano** — Defina as perguntas principais, os tipos de fontes a pesquisar (artigos, web e repositórios), o período e as seções previstas. Inclua um breve registro das tarefas e verificações. Quando a entrada identificar um laboratório, pesquisador responsável, autor, página institucional de laboratório ou perfil de autor, revise o conjunto de publicações. Primeiro confirme a identidade, depois reúna as publicações acessíveis e mapeie a trajetória de pesquisa. Escreva o plano em `outputs/.plans/<slug>.md`. Resuma o plano para o usuário e prossiga imediatamente no mesmo turno com a próxima chamada de ferramenta. Nunca encerre o turno apenas anunciando o próximo passo. Só aguarde confirmação se o usuário tiver solicitado a revisão prévia do plano.
   - Ao atualizar o registro de tarefas do plano, faça alterações pequenas e válidas. Se `edit` falhar por erro de sintaxe JSON ou a alteração exigir um bloco grande de Markdown, reescreva o plano corrigido por inteiro com a ferramenta de escrita. Prossiga até verificar os arquivos finais e a procedência.
2. **Coleta** — Use o subagente `researcher` quando a abrangência justificar delegar a triagem dos artigos antes da síntese. Em temas específicos, pesquise diretamente. Salve os resultados dos pesquisadores em `outputs/.drafts/<slug>-research-*.md`. Ao revisar um conjunto de publicações, o agente principal deve identificar o laboratório ou autor e registrar títulos acessíveis, anos, veículos de publicação, URLs ou DOIs e lacunas em `notes/<slug>-publications.md` antes de delegar a síntese da trajetória. Prefira páginas de publicações dos laboratórios, perfis de autores, arXiv, OpenReview, Semantic Scholar e resultados com URLs estáveis. Registre todas as questões atribuídas com `done`, `blocked` ou `superseded`.
   - Para pesquisadores em paralelo, use a ferramenta de escrita para salvar em `outputs/.plans/<slug>-workflow.js` um script que retorne `await runs.all([...])`. Somente após a gravação bem-sucedida, em uma chamada posterior e nunca em paralelo com a escrita, execute `subagent_workflow` com `{ "file": "./outputs/.plans/<slug>-workflow.js", "async": true, "options": { "globalConcurrencyLimit": 4 } }`. Cada item deve conter uma `key` exclusiva, um `agent` e uma `task` curta com o caminho de saída. Omita `output` dos itens. Apenas `runs.all` está disponível. Não existe `parallel()`.

     ```js
     return await runs.all([
       { key: "foundations", agent: "researcher", task: "Leia outputs/.plans/<slug>.md e escreva outputs/.drafts/<slug>-research-foundations.md." },
       { key: "recent", agent: "researcher", task: "Leia outputs/.plans/<slug>.md e escreva outputs/.drafts/<slug>-research-recent.md." },
     ]);
     ```
3. **Síntese** — Separe consensos, divergências e questões em aberto. Nas revisões de conjuntos de publicações, identifique também de três a cinco trajetórias de pesquisa e de três a cinco artigos que mais mudaram sua direção. Classifique-os pela originalidade em relação a outros trabalhos, pelo rigor metodológico e pela relação com estudos anteriores. Evite se basear apenas no prestígio dos autores. Quando útil, proponha experimentos concretos ou leituras complementares. Use Mermaid para taxonomias, fluxos de métodos ou mapas da trajetória do laboratório quando as fontes sustentarem a estrutura e o diagrama mudar uma decisão de pesquisa. Restrinja a entrega às evidências, à cobertura das fontes e às próximas decisões de pesquisa. Evite produzir materiais operacionais alheios à pesquisa.
4. **Citações** — Acione o agente `verifier` para inserir citações no rascunho e verificar todas as URLs das fontes.
5. **Verificação** — Acione o agente `reviewer` para detectar afirmações sem respaldo, lacunas lógicas, seções obsoletas e resultados críticos apoiados em uma única fonte. Corrija os problemas `FATAL` antes da entrega. Registre os problemas `MAJOR` em Questões em aberto. Se houver problemas `FATAL`, faça mais uma verificação após as correções.
6. **Entrega** — Salve a revisão final em `outputs/<slug>.md`. Registre ao lado, em `outputs/<slug>.provenance.md`, a data, as fontes consultadas, aceitas e rejeitadas, o estado da verificação e os arquivos intermediários usados. Em revisões de conjuntos de publicações, inclua o caminho do registro de publicações e as lacunas pendentes. Antes de encerrar, confirme que ambos os arquivos existem em disco. O rascunho intermediário com citações é insuficiente.
