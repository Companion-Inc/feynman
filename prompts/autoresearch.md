---
description: Testa hipóteses em ciclos limitados, mede os resultados e mantém as melhorias.
args: <ideia>
section: Research Workflows
topLevelCli: true
---
Inicie um ciclo de otimização experimental para $@

Execute os experimentos em primeiro plano, com um limite de iterações e as ferramentas disponíveis nesta sessão.

## 1. Coleta de informações

Se `autoresearch.md` e `autoresearch.jsonl` já existirem, pergunte se o usuário quer retomar a sessão ou recomeçar. Antes de retomar, leia os registros relevantes mais recentes de `CHANGELOG.md`, se o arquivo existir.

Em uma nova sessão, obtenha primeiro as informações abaixo.

- O que otimizar (acurácia do modelo, qualidade da recuperação, perda de treinamento, pontuação de ablação, latência de avaliação etc.)
- Comando para executar o teste de desempenho
- Nome e unidade da métrica e se valores maiores ou menores são melhores
- Arquivos que podem ser alterados
- Limite de iterações (20 por padrão)

## 2. Ambiente

Pergunte ao usuário onde deseja executar os experimentos.

- **Local** — execute no diretório de trabalho atual.
- **Nova branch do Git** — crie uma branch para preservar a principal.
- **Ambiente virtual** — crie antes um ambiente isolado com venv ou conda.
- **Docker** — execute o código em um contêiner Docker isolado.
- **Modal** — apenas se a CLI `modal` estiver instalada e configurada. Escreva scripts com decoradores do Modal e execute-os com `modal run`. Indicado para testes que usam muita GPU e dispensam a persistência de estado entre iterações.
- **RunPod** — apenas se a CLI `runpodctl` estiver instalada e `RUNPOD_API_KEY` estiver configurada. Crie um pod com GPU e execute as iterações via SSH. Indicado para experimentos com estado persistente, grandes conjuntos de dados ou acesso SSH entre iterações.

Aguarde uma resposta clara antes de prosseguir.

## 3. Confirmação

Apresente o plano completo ao usuário antes de começar.

```
Objetivo da otimização   [métrica] ([direção])
Comando do teste         [comando]
Arquivos permitidos      [arquivos]
Ambiente                 [ambiente escolhido]
Limite de iterações      [N]
```

Peça confirmação. Só inicie o ciclo após a aprovação explícita.

## 4. Execução

Crie `autoresearch.md`, `autoresearch.jsonl` e `autoresearch.sh`. Execute o teste de referência e inicie o ciclo.

Em cada iteração, edite, execute o teste, registre o resultado, as evidências e a decisão, compare com a referência e mantenha a alteração, reverta-a ou registre a hipótese que falhou. Repita até receber uma interrupção ou atingir `maxIterations`.

Após o teste de referência e os principais marcos das iterações, acrescente uma entrada breve a `CHANGELOG.md`. Registre o que mudou, a métrica observada, o que falhou e o próximo passo.

Ao relatar os resultados, inclua todas as configurações de `autoresearch.jsonl` com suas métricas, inclusive as revertidas e as que falharam. Mostre como o resultado varia entre todas as configurações e sementes aleatórias testadas. Evite tirar conclusões com base apenas na configuração mais favorável.

## Subcomandos

- `/autoresearch <texto>` — inicia ou retoma o ciclo
- `/autoresearch off` — interrompe o ciclo e preserva os dados
- `/autoresearch clear` — apaga todo o estado e recomeça
