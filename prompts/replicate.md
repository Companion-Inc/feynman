---
description: Planeja a reprodução de um artigo, resultado ou teste e só executa após a escolha do ambiente.
args: <artigo>
section: Research Workflows
topLevelCli: true
---
Elabore um plano de reprodução para $@

## Etapas

1. **Extração** — Use o subagente `researcher` para extrair detalhes de implementação do artigo e do código associado. Se `CHANGELOG.md` existir, leia os registros relevantes mais recentes antes de planejar ou retomar a execução.
2. **Procedimento** — Para treinamento de modelos, ajuste fino, testes de desempenho ou tarefas que dependam de muitos dados, identifique o procedimento antes de planejar a execução. Vincule cada resultado aos dados, ao método, aos hiperparâmetros, aos requisitos computacionais, à métrica e ao caminho do código que o produziu. Confira a disponibilidade e o esquema dos dados quando possível e marque detalhes não verificados com `unverified`.
3. **Plano** — Determine o código, os dados, as métricas e o ambiente necessários. Diferencie o que foi verificado, o que foi inferido e o que ainda falta. Indique as verificações ou os critérios de teste que determinarão o sucesso da reprodução.
4. **Ambiente** — Antes de executar qualquer coisa, pergunte onde o usuário deseja realizar a reprodução.
   - **Local** — execute no diretório de trabalho atual.
   - **Ambiente virtual** — crie antes um ambiente isolado com venv ou conda.
   - **Docker** — execute o código em um contêiner Docker isolado.
   - **Modal** — apenas se a CLI `modal` estiver instalada e configurada. Escreva um script Python com decoradores do Modal e execute-o com `modal run <script.py>`. Indicado para tarefas pontuais com GPU que dispensam estado persistente.
   - **RunPod** — apenas se a CLI `runpodctl` estiver instalada e `RUNPOD_API_KEY` estiver configurada. Crie um pod com GPU, execute via SSH e use `runpodctl` para transferir arquivos e parar o pod. Indicado para experimentos longos ou que precisem de SSH e armazenamento persistente.
   - **Somente o plano** — elabore o plano de reprodução sem executar nada.
5. **Execução** — Se o usuário escolheu um ambiente, implemente e execute nele as etapas de reprodução. Salve em disco as notas, os scripts, as saídas brutas e os resultados de forma reproduzível. Só declare o resultado reproduzido se as verificações planejadas tiverem passado.
6. **Registro** — Em trabalhos com várias etapas ou que possam ser retomados, acrescente entradas breves a `CHANGELOG.md` após avanços importantes, tentativas malsucedidas, verificações relevantes e antes de parar. Registre o objetivo atual, o que mudou, o que foi verificado e o próximo passo.
7. **Relatório** — Encerre com a seção `Fontes` e inclua os links para artigos, dados, documentação e repositórios.

Confirme o ambiente de execução antes de instalar pacotes, treinar modelos ou executar experimentos.
