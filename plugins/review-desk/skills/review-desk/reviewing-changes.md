# Choose the review from the PR and the user's goal

## Identify the task before choosing checks

Read the PR description and changed files. Classify what the change actually does: code, documentation, example/recipe, infrastructure/build/tests, or a mixture. File extensions are clues, not the decision: a Markdown page can contain executable deployment logic, and an example can change a public contract.

Infer the user's intent from the request and subsequent corrections:

| Intent | Useful response |
| --- | --- |
| Understand | Explain who is affected, before/after UX or behavior, why it matters, dependencies and ownership; map it when useful. |
| Consider adopting | Compare the existing path with the proposed path, prerequisites, benefit, operational burden, migration/coexistence and failure behavior. |
| Review or approve | Give supported findings in priority order, useful author questions, and validation limits. Explain what works well briefly. |
| Investigate | Trace the specific concern through source, callers and configuration; separate observations from assumptions. |
| Draft a comment | Return short, ready-to-post Markdown in the user's voice, preserving their edits. |
| Post an agreed comment | Post the agreed wording after explicit authorization, then link to the result. |

Do not ask the user to choose when their request is clear. A follow-up factual question does not need the whole review again. A generic review request calls for the relevant review and concise framing, not every possible output.

## Select checks by the kind of change

| Change | Explain | Review |
| --- | --- | --- |
| Code | Before/after behavior and user experience, why it matters, dependencies/callers, ownership, adoption or migration. | Correctness, API/state/lifecycle contracts, material performance, failure behavior, and validation that can detect the changed risks. Deepen concurrency, recovery or security only where relevant. |
| Documentation | Intended reader, goal, before/after reader journey, why the guide matters, and whether it helps someone succeed. | Clarity, completeness, sequencing, findability, technical accuracy, prerequisites/version compatibility, executable commands, expected results, troubleshooting, links/navigation, and rendering where affected. |
| Examples/recipes | Use case, benefit over the existing path, end-to-end journey, dependencies/resources and ownership. | Reproducibility, runnable artifacts and actual defaults, observable success, validation provenance, supported scope, restart/recovery, output retention and cleanup. |
| Infrastructure/build/tests | Developer/operator workflow, before/after behavior, dependencies and compatibility. | Reproducibility, CI triggers/coverage, resource and permission assumptions, deployment/rollback and failure diagnostics. |
| Mixed | How the parts combine into one user outcome. | Apply the checks to each affected surface and verify code, examples, docs, tests and support claims agree. |

Select the checks with consequences for this PR, not every cell in the table. For a substantial user journey, a compact map can show actions, expected results and friction. A diagram should connect actual managed resources to their owners and distinguish management, execution and state-transfer paths. Avoid decorative maps for simple answers.

## Investigate the choices that matter here

Identify the few design or configuration choices most connected to the stated benefit. Ask why those choices fit this user/workload and what comparison with the existing path is included. The meaningful measure may be fewer setup steps, quality, completion time, throughput, resource use, or recovery effort.

In the [Slime serving tutorial review](https://github.com/ai-dynamo/dynamo/pull/18569#issuecomment-6817185946), routing policy mattered because it affected the serving benefit. Another PR may instead hinge on a storage backend, API default, concurrency model, or migration strategy. These are examples, not mandatory review topics.

Describe missing comparisons as absent from this example. Do not imply the product has no demonstrated benefit elsewhere. Match the claim to evidence capable of establishing it: successful execution does not establish a quality gain, faster performance or production recovery. A small numerical gap or successful API call may be a diagnostic without proving a stronger consistency guarantee. Distinguish source inspection, author-reported validation and independent reproduction. Label condensed or scripted replays beside the demo.

## Turn findings into useful feedback

A finding needs a supported precondition, affected path and material consequence. Anchor it to source and propose the smallest correction. Optional adoption questions and absent benchmarks belong in the summary as non-blocking follow-up; do not emit automatic QUESTION findings merely to populate a review or hold the PR in a review loop.

Use short, conversational questions: the observation, why it matters, and a concrete request. Preserve the user's wording corrections. A bounded docs/example PR need not implement an entire roadmap, but it should accurately explain its contract and limitations. Surface expensive prerequisites and material limits before setup; put saving/exporting outputs before destructive cleanup.

Example:

> what improves for someone moving from the existing path to this setup? has that comparison been included in this example? if not, can we distinguish what this walkthrough validates from the benefits it does not measure?

Drafting does not authorize posting, requesting changes, resolving threads, or messaging others. An explicit request to post the agreed comment authorizes that action without another confirmation. Automated factory posting retains its existing authorization path.
