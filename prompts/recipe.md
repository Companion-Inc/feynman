---
description: Classifica procedimentos de treinamento de modelos com base em artigos, dados, documentação e código.
args: <tarefa-ou-artigo>
section: Research Workflows
topLevelCli: true
---
Encontre procedimentos de treinamento de modelos que possam ser implementados para $@

Crie um identificador curto para a tarefa (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens). Use o mesmo identificador em todos os arquivos desta execução.

## Arquivos obrigatórios

- `outputs/.plans/<slug>-recipe.md`
- `outputs/.drafts/<slug>-recipe-research.md`
- `outputs/<slug>-recipe.md`
- `outputs/<slug>-recipe.provenance.md`

## Etapas

1. **Plano** — Escreva em `outputs/.plans/<slug>-recipe.md` a tarefa, o teste ou comportamento desejado, os tipos de fontes, as restrições de viabilidade e o registro das tarefas. Prossiga automaticamente após escrever o plano.
2. **Pesquisa** — Use o subagente `researcher` quando precisar consultar muitos artigos ou repositórios. Em tarefas específicas, colete as evidências diretamente. Comece pelas evidências de resultados. Scripts de exemplo por si só são insuficientes.
3. **Extração** — Para cada abordagem promissora, vincule o resultado observado ao procedimento exato que o produziu. Inclua artigo ou relatório, teste e resultado, dados, método de treinamento, principais hiperparâmetros, requisitos computacionais, caminho do código e documentação atual.
4. **Validação dos dados** — Confira a disponibilidade de cada conjunto, suas divisões e colunas e a compatibilidade do formato com o método. Use `hf_dataset_info` para dados do Hugging Face quando disponível. Se não verificou diretamente o esquema ou a disponibilidade, use `unverified` e evite sugerir que os dados podem ser usados.
5. **Implementação** — Encontre código funcional ou documentação oficial para o treinamento escolhido. Use `hf_repo_files` e `hf_repo_read_file` em repositórios relevantes do Hugging Face Hub. Prefira documentação oficial atual e repositórios mantidos ativamente. Registre os caminhos exatos, nomes de funções e classes e formatos dos comandos quando disponíveis.
6. **Síntese** — Escreva primeiro `outputs/.drafts/<slug>-recipe-research.md` e depois salve um relatório conciso com a classificação em `outputs/<slug>-recipe.md`.
7. **Verificação** — Antes da entrega, verifique os links das fontes principais e a disponibilidade dos dados e do código do procedimento mais bem classificado. Só mantenha fontes, dados ou caminhos de código que não pôde conferir se estiverem marcados como `blocked` ou `unverified`.
8. **Procedência** — Registre em `outputs/<slug>-recipe.provenance.md` a data, as fontes consultadas, aceitas e rejeitadas, o estado da verificação e os caminhos dos arquivos.

## Estrutura obrigatória do relatório

- **Recomendação** — Qual procedimento testar primeiro e por quê.
- **Classificação** — Uma linha da tabela por candidato, com fonte, resultado, dados, método, hiperparâmetros, recursos computacionais, código ou documentação e estado da verificação.
- **Notas sobre os dados** — Esquema, divisão, tamanho e restrições de licença ou acesso, quando verificados.
- **Plano de implementação** — Etapas mínimas para executar o procedimento mais bem classificado.
- **Lacunas conhecidas** — Código ausente, dados inacessíveis, hiperparâmetros pouco claros ou testes incompatíveis.
- **Fontes** — Links para todos os artigos, repositórios, conjuntos de dados e páginas de documentação usados.

Só declare que um método representa o estado da arte, foi reproduzido ou está pronto para produção quando as verificações comprovarem isso. Use `verified`, `unverified`, `blocked` e `inferred` com precisão.
