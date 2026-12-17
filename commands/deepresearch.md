---
description: Run a thorough, source-heavy investigation on a topic and produce a durable research brief with inline citations.
argument-hint: <topic>
---
Run deep research for: $@

## Required Artifacts

Derive a short slug from the topic: lowercase, hyphenated, no filler words, at most 5 words.

Every run must leave these files on disk:
- `outputs/.plans/<slug>.md`
- `outputs/.drafts/<slug>-draft.md`
- `outputs/.drafts/<slug>-cited.md`
- `outputs/<slug>.md` or `papers/<slug>.md`
- `outputs/<slug>.provenance.md` or `papers/<slug>.provenance.md`

Do not create placeholder drafts, final outputs, or provenance files before their stage. If any capability fails, continue in degraded mode and still write a blocked or partial final output and provenance sidecar. Never end with chat-only output or with only an explanation in chat. Use `Verification: BLOCKED` when verification could not be completed.

## Step 1: Plan

Create `outputs/.plans/<slug>.md` immediately. The plan must include:
- Key questions
- Evidence needed
- Scale decision
- Task ledger
- Verification log
- Decision log

Make the scale decision before assigning owners in the plan. If the topic is a narrow "what is X" explainer, the plan must use lead-owned direct search tasks only; do not allocate researcher subagents in the task ledger.

After writing the plan, summarize it in a few lines and continue immediately in the same turn with the next tool call; never end a turn with a message that only announces what you will do next. Stop for confirmation only when the user explicitly asked to review the plan first; then ask `Proceed with this deep research plan? Reply "yes" to continue, or tell me what to change.`, and if they request changes, update `outputs/.plans/<slug>.md` before asking again.

## Step 2: Scale

Use direct search for:
- Single fact or narrow question, including "what is X" explainers
- Work you can answer with 3-10 tool calls

For "what is X" explainer topics, you MUST NOT spawn researcher subagents unless the user explicitly asks for comprehensive coverage, current landscape, benchmarks, or production deployment.
Do not inflate a simple explainer into a multi-agent survey.

Use subagents only when decomposition clearly helps:
- Direct comparison of 2-3 items: 2 `feynman-researcher` subagents
- Broad survey or multi-faceted topic: 3-4 `feynman-researcher` subagents
- Complex multi-domain research: 4-6 `feynman-researcher` subagents

## Step 3: Gather Evidence

Prefer abstracts, HTML pages, official docs, and paper metadata. Read full text only for the few papers the conclusions depend on.

If direct search was chosen:
- Skip researcher spawning entirely.
- Search and fetch sources yourself.
- Use multiple search terms/angles before drafting. Minimum: 3 distinct queries for direct-mode research, covering definition/history, mechanism/formula, and current usage/comparison when relevant.
- Record the exact search terms used in `outputs/.drafts/<slug>-research-direct.md`.
- Write notes to `outputs/.drafts/<slug>-research-direct.md`.
- Continue to synthesis.

If subagents were chosen:
- Write a brief for each researcher first, such as `outputs/.plans/<slug>-T1.md`. Include the topic, scope, evidence requirements, and a distinct output path under `outputs/.drafts/`.
- Use OMP’s native `task` tool with `feynman-researcher`. In batch mode, give it shared `context` and one item per research track in `tasks`, even when launching a single item. In flat mode, submit one item per call. Each item specifies its `agent`, a short `task` naming the brief and output path (or `steps` when exposed), and `solutionSpace`. Use the shared workspace (`isolated: false` when exposed). Use the same invocation rules for citation and review.
- Continue independent work while tasks run. Use OMP’s argument-free `wait` for pending jobs. Check the completion status of every research track and verify each output on disk. Update the plan ledger and verification log with failures and missing artifacts before synthesis. Continue with a blocked or partial draft if research failed.
- If a PDF parser or paper fetch fails, continue from metadata, abstracts, and web sources, and record the failed check.

## Step 4: Draft

Write the report yourself. Do not delegate synthesis.

Save to `outputs/.drafts/<slug>-draft.md`.

Include:
- Executive summary
- Findings organized by question/theme
- Evidence-backed caveats and disagreements
- Open questions
- No invented sources, results, figures, benchmarks, images, charts, or tables

Before citation, sweep the draft:
- Every critical claim, number, figure, table, or benchmark must map to a source URL, research note, raw artifact path, or command/script output.
- Remove or downgrade unsupported claims.
- Mark inferences as inferences.

## Step 5: Cite

If direct search/no researcher subagents was chosen:
- Do citation yourself.
- Verify reachable HTML/doc URLs with available fetch/search tools.
- Copy or rewrite `outputs/.drafts/<slug>-draft.md` to `outputs/.drafts/<slug>-cited.md` with inline citations and a Sources section.
- Do not spawn the `feynman-verifier` subagent for simple direct-search runs.

If researcher subagents were used, run the `feynman-verifier` agent after the draft exists. This step is mandatory and must complete before any reviewer runs.

**Citation task.** Use OMP’s `task` tool with `feynman-verifier`. Assign the draft and research file paths, ask it to verify the cited URLs, and direct it to write `outputs/.drafts/<slug>-cited.md`. Wait for completion and check the file before review. If it is missing, recover the returned work or record the citation step as blocked.

## Step 6: Review

If direct search/no researcher subagents was chosen:
- Review the cited draft yourself.
- Write `outputs/.drafts/<slug>-verification.md` with FATAL / MAJOR / MINOR findings and the checks performed.
- Fix FATAL issues before delivery.
- Do not spawn the `feynman-reviewer` subagent for simple direct-search runs.

If researcher subagents were used, only after `outputs/.drafts/<slug>-cited.md` exists, run the `feynman-reviewer` agent against it.

**Review task.** Use OMP’s `task` tool with `feynman-reviewer`. Assign the cited brief and ask for unsupported claims, logical gaps, dead or unverifiable citations, single-source critical claims, and overstated confidence. Direct it to write findings to `outputs/.drafts/<slug>-verification.md`. Wait for completion and check the findings before revising. If the reviewer flags FATAL issues, fix them before delivery and run one more review pass. Note MAJOR issues in Open Questions and mark unresolved review gaps explicitly.

When applying reviewer fixes, do not issue one giant `edit` tool call with many replacements. Use small localized edits only for 1-3 simple corrections. For section rewrites, table rewrites, or more than 3 substantive fixes, read the cited draft and write a corrected full file to `outputs/.drafts/<slug>-revised.md` instead.

The final candidate is `outputs/.drafts/<slug>-revised.md` if it exists; otherwise it is `outputs/.drafts/<slug>-cited.md`.

## Step 7: Deliver

Copy the final candidate to:
- `papers/<slug>.md` for paper-style drafts
- `outputs/<slug>.md` for everything else

Write provenance next to it as `<slug>.provenance.md`:

```markdown
# Provenance: [topic]

- **Date:** [date]
- **Rounds:** [number of research rounds]
- **Sources consulted:** [count and/or list]
- **Sources accepted:** [count and/or list]
- **Sources rejected:** [dead, unverifiable, or removed]
- **Verification:** [PASS / PASS WITH NOTES / BLOCKED]
- **Plan:** outputs/.plans/<slug>.md
- **Research files:** [files used]
```

Before responding, verify on disk that all required artifacts exist. If verification could not be completed, set `Verification: BLOCKED` or `PASS WITH NOTES` and list the missing checks.

Final response should be brief: link the final file, provenance file, and any blocked checks.
