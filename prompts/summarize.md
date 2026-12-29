---
description: Resume artigos, relatórios, arquivos README, PDFs e outras fontes com leitura por trechos para textos longos.
args: <fonte> [--window-size <caracteres>] [--overlap <caracteres>] [--tier1-threshold <caracteres>] [--tier2-threshold <caracteres>]
section: Research Workflows
topLevelCli: true
---
Resuma a seguinte fonte de pesquisa.

$@

Crie um identificador curto a partir do nome do arquivo ou do domínio da URL (até cinco palavras em minúsculas, sem termos supérfluos, separadas por hífens, como `attention-is-all-you-need`). Use o mesmo identificador em todos os arquivos desta execução.

## Por que usar o método RLM

A sumarização convencional inclui o documento inteiro no contexto. Acima de cerca de 15 mil tokens, o modelo pode perder informações do início à medida que a janela se enche. Este fluxo mantém o documento em disco como variável externa e lê janelas limitadas. Assim, o uso de contexto depende do tamanho da janela.

O nível 1 é uma exceção intencional. Para entradas abaixo do primeiro limite, é seguro ler o texto diretamente e a divisão em janelas traria trabalho desnecessário.

## Controles da janela de contexto

- `--window-size <caracteres>` (padrão `6000`)
- `--overlap <caracteres>` (padrão `500`)
- `--tier1-threshold <caracteres>` (padrão `8000`)
- `--tier2-threshold <caracteres>` (padrão `60000`)

Confira se `window-size > overlap` e `tier1-threshold < tier2-threshold`. Se algum valor for inválido, pare e explique o erro de configuração.

Registre os valores usados uma vez por execução no formato `[summarize] config window=<w> overlap=<o> tier1=<t1> tier2=<t2>`.

---

## Etapa 1 — Obtenção, validação e medição

Faça todas as verificações antes de escolher o nível para evitar falhas dispendiosas no meio do nível 3.

- **URL de repositório do GitHub** (`https://github.com/owner/repo`, exatamente quatro barras) — baixe o README em formato bruto. Tente `https://raw.githubusercontent.com/{owner}/{repo}/main/README.md` e depois `/master/README.md`. Evite resumir a página HTML do repositório.
- **URL remota** — baixe para o disco com `curl -sL -o outputs/.notes/<slug>-raw.txt <url>`. Nunca use `fetch_content`, pois o retorno entraria diretamente no contexto e violaria o princípio de variável externa do RLM.
- **Arquivo local ou PDF** — copie ou extraia o conteúdo para `outputs/.notes/<slug>-raw.txt`. Para PDFs, extraia o texto com `pdftotext` ou equivalente antes de medir.
- **Arquivo vazio ou falha no download** — se o arquivo tiver menos de 50 bytes após o download, pare e informe o erro ao usuário antes de selecionar o nível.
- **Conteúdo binário** — se o arquivo tiver mais de 1 KB e menos de 100 caracteres de texto legível, pare e avise que o conteúdo parece binário ou ainda precisa ser extraído.
- **Resumo existente** — se `outputs/<slug>-summary.md` já existir, pergunte se o usuário deseja sobrescrevê-lo ou usar outro identificador. Aguarde a confirmação.

Conte os caracteres do texto decodificado. Contar bytes inflaria o total para caracteres multibyte em UTF-8. Registre `[summarize] source=<source> slug=<slug> chars=<count>`.

---

## Etapa 2 — Escolha do nível

| Caracteres | Nível | Estratégia |
|---|---|---|
| < `<tier1-threshold>` | 1 | Leitura direta do conteúdo completo, segura para textos curtos |
| `<tier1-threshold>` – `<tier2-threshold>` | 2 | RLM simplificado com extração por janelas no Bash e notas progressivas em disco |
| > `<tier2-threshold>` | 3 | RLM completo com divisão em blocos no Bash e subagentes de pesquisa em paralelo |

Registre `[summarize] tier=<N> chars=<count>`.

---

## Nível 1 — Leitura direta

Leia `outputs/.notes/<slug>-raw.txt` na íntegra. Resuma diretamente no formato de saída e salve em `outputs/<slug>-summary.md`.

---

## Nível 2 — Leitura por janelas com RLM simplificado

Mantenha o documento em disco. Extraia janelas de `<window-size>` caracteres pelo Bash.

```python
# A ferramenta de leitura usa posições por linha.
# Use o Bash para delimitar as janelas por caractere.
with open("outputs/.notes/<slug>-raw.txt", encoding="utf-8") as f:
    f.seek(n * <window-size>)
    window = f.read(<window-size>)
```

Para cada janela, siga as etapas abaixo.

1. Extraia as afirmações principais e as evidências.
2. Acrescente as notas a `outputs/.notes/<slug>-notes.md` antes de ler a próxima janela. Assim, se a sessão for interrompida, o trabalho já feito estará salvo.
3. Registre `[summarize] window <N>/<total> done`.

Sintetize `outputs/.notes/<slug>-notes.md` em `outputs/<slug>-summary.md`.

---

## Nível 3 — RLM completo com blocos em paralelo

Cada bloco recebe uma nova janela de contexto de um subagente de pesquisa. O limite de `<window-size>` caracteres por subagente evita sobrecarregar o contexto.

Em artigos acadêmicos, argumentos com várias frases podem atravessar a divisão entre blocos. Use a sobreposição configurada para que uma afirmação dividida apareça inteira em pelo menos um dos blocos vizinhos.

### 3a. Divisão do documento

```python
import os
os.makedirs("outputs/.notes", exist_ok=True)

with open("outputs/.notes/<slug>-raw.txt", encoding="utf-8") as f:
    text = f.read()

chunk_size, overlap = <window-size>, <overlap>
chunks, i = [], 0
while i < len(text):
    chunks.append(text[i : i + chunk_size])
    i += chunk_size - overlap

for n, chunk in enumerate(chunks):
    # Complete o índice com zeros para ordenar os arquivos (chunk-002 antes de chunk-010).
    with open(f"outputs/.notes/<slug>-chunk-{n:03d}.txt", "w", encoding="utf-8") as f:
        f.write(chunk)

print(f"[summarize] chunks={len(chunks)} chunk_size={chunk_size} overlap={overlap}")
```

### 3b. Aviso antes da delegação

Avise brevemente o usuário. “A fonte tem cerca de <chars> caracteres. Vou analisar <N> blocos com <N> subagentes de pesquisa.” Prossiga automaticamente. Só peça confirmação ou aguarde uma resposta se o usuário tiver solicitado a revisão antes da execução.

### 3c. Distribuição das tarefas de pesquisa

Use um único fluxo assíncrono, com uma chave estável por bloco e limite de quatro tarefas simultâneas. Salve o script em `outputs/.plans/<slug>-workflow.js` com a ferramenta de escrita. Somente após a gravação bem-sucedida, em uma chamada posterior e nunca em paralelo com a escrita, acione `subagent_workflow` com `{ "file": "./outputs/.plans/<slug>-workflow.js", "async": true, "options": { "globalConcurrencyLimit": 4 } }`. Adapte o exemplo abaixo à lista real de blocos. Mantenha a restrição de fonte única e indique o caminho de saída dentro da tarefa de cada subagente. Omita `output` dos itens.

```js
return await runs.all([
  { key: "chunk-NNN", agent: "researcher", task: "Leia APENAS outputs/.notes/<slug>-chunk-NNN.txt. Extraia as afirmações principais, a metodologia ou abordagem técnica e as evidências citadas. Não use web_search nem acesse URLs externas. O resumo deve se limitar a essa fonte. Se uma afirmação parecer cortada no início ou no fim do arquivo, marque-a com BOUNDARY PARTIAL. Salve em outputs/.notes/<slug>-summary-chunk-NNN.md." },
]);
```

Leia os resultados concluídos antes de agregá-los. `runs.all` devolve uma lista ordenada, inclusive com as falhas comuns dos subagentes. Inspecione cada `ok` e erro. Falhas de validação ou infraestrutura ainda podem interromper o fluxo. Os caminhos relativos partem da área de trabalho. Confira se os resumos de cada bloco estão em disco e use a referência devolvida para localizar os que faltarem. Registre os blocos ausentes e as falhas. O aviso de início assíncrono é insuficiente para considerar o resumo concluído.

### 3d. Agregação

Quando todos os subagentes retornarem, confira se cada `outputs/.notes/<slug>-summary-chunk-NNN.md` esperado existe. Registre os índices dos blocos ausentes na seção Lacunas de cobertura. Se a cobertura for parcial, prossiga e indique as lacunas.

Ao sintetizar, siga estas orientações.

- **Elimine repetições** — mantenha a formulação mais completa de cada afirmação repetida em vários blocos.
- **Resolva conflitos entre blocos** — quando houver contradições entre blocos vizinhos, prefira a versão com mais contexto de apoio.
- **Remova os marcadores BOUNDARY PARTIAL** quando houver uma versão completa em um bloco vizinho.

Salve em `outputs/<slug>-summary.md`.

---

## Formato de saída

Todos os níveis geram o mesmo tipo de documento em `outputs/<slug>-summary.md`.

```markdown
# Resumo de [título do documento ou nome do arquivo de origem]

**Fonte** — [URL ou caminho do arquivo]
**Data** — [AAAA-MM-DD]
**Nível** — [1 / 2 (N janelas) / 3 (N blocos)]

## Afirmações principais
[Liste de três a sete afirmações centrais, uma por item.]

## Contexto na área
[Explique como a fonte se posiciona, quais trabalhos ou linhas de pesquisa ela afirma ampliar e quais inferências ainda carecem de verificação externa. Não invente informações sobre autores ou laboratórios. Use `/lit` para uma visão do conjunto de publicações.]

## Pontos técnicos decisivos
[Classifique de duas a quatro contribuições ou decisões essenciais por originalidade e importância. Compare cada uma com os trabalhos anteriores quando a fonte oferecer evidências suficientes.]

## Fundamentos da metodologia
[Explique desde os princípios básicos a abordagem, os dados, o tipo de evidência, a avaliação, as referências de comparação e as possíveis falhas. Omita apenas se a fonte não tiver seção de metodologia ou evidências.]

## Limitações
[Indique o que a fonte identifica explicitamente como frágil, incompleto ou fora do escopo.]

## Perguntas para aprofundar
[Formule três perguntas que mudariam a próxima decisão de pesquisa, com base na discussão, nas limitações, nos resultados ou nos problemas em aberto da fonte.]

## Parecer
[Em um parágrafo, explique o que o documento demonstra, qual é sua credibilidade e quem deveria lê-lo.]

## Fontes
1. [Título ou nome do arquivo] — [URL ou caminho do arquivo]

## Lacunas de cobertura *(apenas no nível 3, se algum bloco falhar)*
[Índices dos blocos ausentes e seus intervalos aproximados em bytes]
```

Antes de terminar, confira se `outputs/<slug>-summary.md` existe em disco.

Inclua em Fontes apenas a fonte cuja disponibilidade foi confirmada na etapa 1. Dispense o subagente `verifier`, pois não há URLs reconstruídas de memória para verificar.
