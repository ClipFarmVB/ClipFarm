# Run start

Read **once, at the start of a run**: what mode and scope this run has, what it may push to, what capabilities to check, and how work is chosen. None of it changes mid-run.

Part of the unattended-run brief — see [`README.md`](./README.md).

| file | when to read it |
|---|---|
| [`START.md`](./START.md) | once, at the start of a run |
| [`RULES.md`](./RULES.md) | **every iteration** |
| [`REVIEW.md`](./REVIEW.md) | a lap that reviews a PR |
| [`BRIEFS.md`](./BRIEFS.md) | a lap that spawns a round, cold or semi-cold |
| [`FIX.md`](./FIX.md) | a lap that fixes findings |
| [`TICKETS.md`](./TICKETS.md) | a lap that implements a ticket, or a card to file |
| [`REPORTING.md`](./REPORTING.md) | end of the run |
| [`RATIONALE.md`](./RATIONALE.md) | optional background |

---

## Mode

A run has a **mode**, set in [This run](#this-run) before it starts. There are two,
and what differs is *which steps run*.

Rules defined in terms of a step 3 that does not run take a consequential
adjustment in `review-only` mode. **Each is amended where it lives, not here** —
this paragraph is an index, and if it disagrees with the rule it names, the rule
wins. Deliberately no count: an index that promises a number goes stale the
moment an amendment is added, and this one already did.

Note first that one change in this diff is **not** mode-specific: a judgement
call now outranks the ceiling and the budget when choosing an `unsettled`
reason, in `build` as much as in `review-only`. It is described under
[choosing a reason](FIX.md#when-you-cannot-fix-it-choosing-a-reason) and listed here
only so it is not mistaken for
a `review-only` amendment.

What is amended *by the mode*: the stop rule in
[Choosing work](#choosing-work), which
decides whether a `review-only` run proceeds at all; the scope subsection of
[This run](#this-run); the step-3 reserve, and the arithmetic that sizes it;
what a spent budget does; step 3 itself and everything under [Working a
ticket](TICKETS.md#working-a-ticket); two report bullets that go empty, one that is added
(which PRs the scope filter excluded); the report's required first line; and
the report's title.

| mode | steps 1 and 2 — review, fix | step 3 — ticket work |
|---|---|---|
| `build` — the default | yes | yes |
| `review-only` | yes | **no** |

**`review-only` restates nothing about how step 1 works.** Not ordering, not the
ceiling, not the budget, not the marker scheme, not the settle bar. It is a switch
on step 3, not a second brief. If anything in this section reads like a
*rule* about step 1, that is a bug in this section: go to
[step 1](REVIEW.md#step-1--which-prs-need-a-round) and follow what is written there.

**One exception, and it is deliberate: the review-scope filter below is a real
addition to selection.** It is written into step 1's selection rule itself so that
the authoritative statement and the enforced one are the same sentence — a filter
described only here would be discarded by the paragraph you are reading.

That warning is not decoration. The first draft of this feature restated selection
as "every open PR carrying neither `review-settled` nor `unsettled`" and so
silently dropped the trailing **and that label's carve-out has not fired** — which
is the clause that lets an author's fix-in-response-to-a-review re-open the PR. A
loop shipped with that wording would have made its own feedback path invisible to
itself.

**Why it exists.** Ticket supply is not the constraint; the open PR queue is.
`build` mode reaches step 3 only once the queue is clear, and reserves budget
against that possibility even on nights when it never arrives. `review-only`
spends the whole night on the queue.

**With one qualification that belongs here rather than in a budget note: at the
default `review scope: own`, "the queue" means this account's PRs** — a
fraction of the open set, and on this repo usually well under half. So the mode
does not, by default, address the backlog the paragraph above describes; it
addresses this account's share of it. That is a deliberate call (reviewing
other people's work unattended is a social change, not a technical one) and it
is defensible, but it means `review-only` at `own` is a narrower instrument
than "the queue is the bottleneck" implies. Run `review scope: all` when the
whole queue is what you actually want cleared.

### What it may push to, and what follows from that

The hard rule is [only push to PRs this account opened](RULES.md#hard-rules). At
`review scope: own` every in-scope PR is by definition this account's, so a
`review-only` run **can** push — to fix findings on work earlier runs opened.
That is the point of the mode: review the queue *and* clear it.

At `review scope: all` the queue also contains other accounts' PRs, and those it
still may not touch. So what it cannot push to is *other people's* work — and
since 2026-08-29 that is the whole of it; see
[The push test](RULES.md#the-push-test), which no longer reads commit authorship.

Two things follow, and both matter more than they look.

- **Two concurrent runs could now collide, and nothing structural prevents it.**
  This used to be answered by construction: `review-only` created no branches, so
  it never pushed, so two modes could not push to the same branch. That
  construction is gone — both modes now push to this account's branches.

  What is left is not a guarantee. `mode` is a single value in
  [This run](#this-run), so the brief cannot *express* two runs at once; that is
  an absence of expression, not an enforcement mechanism, and nothing stops two
  loops being started by hand. If that ever happens the failure is concrete: one
  run pushes a fix to a branch the other is mid-cycle on, the head moves under
  its rounds, and every round it has open is voided by the SHA test.

  The counters have the same exposure and always did — the ceiling and the budget
  are windowed by time and by the `reopened:` marker, with no notion of run
  identity, so a concurrent run's markers are counted as this one's.

  **So: do not start a second run while one is live.** That is scheduling
  discipline, stated plainly, because there is no longer a construction to hide
  behind. If concurrency is ever wanted, runs need an identity — in the markers
  and in the counters — and that is the work, not a wording change here.
- **Step 2 runs in full at `own`.** That is the whole of an `own` queue since the
  push test stopped reading commit authorship, so `review-only` fixes findings and
  re-reviews exactly as `build` does, and the difference between the modes is step
  3, not step 2. At
  `review scope: all` the other accounts' PRs are the ones step 2 cannot fix:
  describe the fix in a comment, apply `unsettled`, and post the reason that
  fits — `not our branch @ <sha>` when the fix is straightforward but
  unpushable, `needs a decision @ <sha>` when the finding needs a judgement
  nobody unattended should make. Those two are what *step 2* produces, and they
  are **not** the whole reason set: a PR stopped by the ceiling or the budget
  still takes `ran out of rounds @ <sha>`, in this mode as in `build`. That
  sentence is a pointer, not a restatement — it exists because a reader meeting
  two reasons here would otherwise take them as exhaustive. The reasons
  themselves are defined under [the terminal labels and their
  reasons](REVIEW.md#the-terminal-labels-and-their-reasons); if this
  bullet ever disagrees with them, they win. The second is not optional
  tidiness. Only `needs a decision` routes a PR to a human; giving a judgement
  call the `not our branch` reason means the next unrelated push clears it and
  the question is never asked.

**At `review scope: all`, a `review-only` run can still close findings on
another account's PR without ever pushing a fix itself.** (At `own` it simply
pushes the fix, like any other run.) The settle bar wants a semi-cold check,
and a semi-cold round checks a fix *whoever pushed it*: on another account's
branch, that is the author responding to the review, and [the brief requires
that case to work](BRIEFS.md#cold-and-semi-cold-rounds) precisely so an `unsettled: not
our branch` PR is not stranded. So `unsettled: not our branch` is a **waypoint,
not a terminus** — the author's next push re-opens the PR, and the next run's
semi-cold round is what closes the finding.

What a single night in this mode delivers is **findings written where the author
will act on them**, plus `review-settled` on the PRs that cleared the settle
bar with green checks on the head being settled.
What the mode delivers *over several nights* is the full cycle: review, fix,
re-review, settle.

**At `review scope: own` the mode runs its own cycle end to end.** Every
in-scope PR is this account's, and every one is one it may push to — see
[The push test](RULES.md#the-push-test) — so it reviews, fixes what needs no
judgement, and re-reviews, without waiting on anyone. That is the mode working as
intended, and it is what the push rule changes of 2026-08-25 and 2026-08-29
bought.

*This paragraph previously said the opposite.* Under the old rule — push only to
branches **this run** created — a `review-only` night created no branches and so
could push to none of them: it parked the whole queue at `not our branch` and
the next night skipped everything. That was measured, not predicted: seven of
eight PRs in one working set, all this account's own earlier work. Keying the
rule on the account rather than the run is what removed it.

**At `review scope: all` the older caveat still holds** for the part of the
queue this account does not own: those PRs can be reviewed but not fixed, so
they depend on their authors pushing, and the multi-night loop is the mechanism
that closes them.

### Scope: whose PRs get reviewed

**The value to write is `own` in both modes unless a human decides otherwise:
only PRs whose author is the account the run posts as. Reviewing other people's
PRs is off, and turning it on is a human's call** — posting unattended reviews on
a teammate's work overnight is a social change, not a technical one, and it has
not been agreed.

"Default" here means the value an operator should normally write, **not** a value
to assume when none is written. An absent line is an unfinished edit, not a
choice; see the block below.

Set it in [This run](#this-run), alongside the mode:

```
review scope: own      # or: all
```

**This binds `build` too, deliberately.** The instruction not to review other
people's work unattended is not scoped to one mode, so neither is the default.

**Scope sits in front of everything, including the carve-outs.** A PR the filter
excludes is invisible to every downstream rule, so its labels stop meaning what
they say: a teammate's PR carrying `unsettled: needs a decision` promises that
removing the label brings it back in, and under scope `own` that promise does not
hold on any night. Same for `not our branch` and `ran out of rounds`, whose
carve-outs fire on a commit that the loop will never look at.

That is not an argument for scoping to `all` — it is a thing to **say out loud**.
Un-parking someone else's PR takes a human setting `review scope: all` for that
run, and the report's exclusion list is what tells them the PR is waiting on
exactly that.

**An out-of-scope PR is not an unreviewed one** — but be honest about what that
means on the PR itself. Step 1's filter puts such a PR *outside the queue*
rather than in it and skipped, so no round is owed and no label is missing. It
does, however, receive **nothing at all**: no round, no marker, no review, no
label, no comment. On the PR, it is indistinguishable from one this run never saw
— because that is what it is.

That is the one place this document's own principle — state should be
recoverable from the PR — does not hold, and it cannot: writing a marker to say
"deliberately not reviewed" would put a non-round in the stream every rule reads.
So the **report is the only record**, which is why naming the excluded PRs there
is a requirement and not a courtesy. A reader who wants to know why a PR went
untouched has exactly one place to look.

**Scope and pushability are the same test**, and both read `.user.login` on the
PR:

| question | test |
|---|---|
| may this run *review* the PR? | is `.user.login` this account, or is scope `all`? |
| may this run *push* to it? | is `.user.login` this account? |

So at `review scope: own` everything in the queue is pushable. At `all`, other
accounts' PRs are reviewable but not pushable at all.

*These have been three different rules.* Until 2026-08-25 the push test asked
which run created the branch, so a PR this account opened on an earlier night was
in scope to review and out of bounds to push to — the common case, and what
stalled the loop. Until 2026-08-29 it also refused any branch carrying a commit
authored by another login, which fired on ten of eleven PRs in one measured
queue and was a false positive every time; see
[The push test](RULES.md#the-push-test) for why authorship cannot answer the
question it was being asked.

### When a `review-only` run is done

It ends when either is true:

- **no in-scope PR needs a round**, by the test in
  [step 1](REVIEW.md#step-1--which-prs-need-a-round) — not a restatement of it, *that*
  test, carve-outs and the check-held clause included; or
- the round budget is spent.

**Do not paraphrase the first condition.** The obvious phrasing — "every
in-scope PR carries `review-settled` or `unsettled`" — drops the trailing *and
that label's carve-out has not fired*, which is the clause that lets an author's
push re-open an `unsettled: not our branch` PR. A `review-only` run is the mode
most likely to be running while authors are asleep and then awake; a run that
reads a re-opened PR as terminal halts with budget in hand and the fix
unreviewed, which is the "waypoint, not a terminus" promise broken exactly where
it matters. This is the failure [Mode](#mode) warns about, so it gets no
exception here.

On the second, see [the budget rule](RULES.md#the-run-budget) — that is where the
amendment lives, and it is the statement that governs.

---

## This run

**No staleness date here on purpose.** A date only tested freshness by proxy: it
went stale whenever an operator changed the labels, the mode or the environment
without editing it, and the run then stopped and asked about a block that was
in fact current. That is a false stop on the common path, which costs a whole
night.

**What replaces it: say what you read.** Echo the mode, the review scope and any
narrowing verbatim into the log on the first iteration and into the report, as
the values you are actually operating under. A block nobody updated then shows
up as a wrong scope in the report — visible, and after one night rather than
never — instead of as a date nobody maintained. Do **not** infer that a block
is stale and act on the inference; the operator owns this section, and a run
that second-guesses it is guessing.

The one case that still stops the run is an unreadable block, not an old one:
if the block is missing, or any value is one you do not recognise, stop and
ask — see below.

```
mode: build            # or: review-only
review scope: own      # or: all
wip limit: 6           # a whole number, 1 to 6
```

**If this block is missing, or any value is one you do not recognise, stop
and ask** — do not assume. The defaults named here are `build`, `own` and `6`, and
they are what an operator who wrote the block intended; an operator who deleted
it, or typed something else, has not told you anything. This section is the one
a human rewrites each run, so a missing block is as likely to mean "half-edited"
as "left at defaults", and the two differ by whether the run reviews other
people's work.

**`wip limit` is the most work in flight at once** (CF-563) — see [the WIP
limit and areas](RULES.md#the-wip-limit-and-areas) for what it counts. One
thing overrides it downward and nothing overrides it upward: a [capability
check](#first-establish-what-you-can-actually-do) that finds no worktree
isolation runs the whole night at 1. In `review-only` the limit applies to PR
cycles alone. Like `review scope`, it is not
overridable from the starting instruction — a higher limit multiplies what the
night spends and how many PRs can collide, which is the operator's call and is
written here.

**Six is where it is set, and what to lower it from is measured.** Areas are
exact files, so what can still collide is an implementer's edit outside its
plan, or a ticket turned away because its area was held — and [the
report](REPORTING.md#reporting-1) lists both, every night. Lower it from those
lists, not from a feeling that six is a lot.

See [Mode](#mode). The mode decides whether ticket work happens at all; *which*
tickets is governed by [Choosing work](#choosing-work) under Standing policy,
not by the block below.

**An operator can pass the mode with the run instead of editing this block.** A
mode given in the starting instruction — `Mode: review-only` in the `/loop`
prompt, which is what `.claude/skills/overnight/SKILL.md` sends — **overrides
the block for that run**, and nothing is edited, committed or merged. The block
remains the default, and is what a run that was passed nothing operates under.

The point is that changing the mode used to cost a PR against this file. A mode
is a property of one night, this file is shared state, and the two were coupled
only by where the value happened to live.

**Mode is the only value that may arrive that way.** `review scope` is
deliberately not overridable from the prompt: `all` means reviewing other
people's PRs unattended, which [Scope](#scope-whose-prs-get-reviewed) says takes
a human setting it for that run, and a word typed into a starting instruction is
not that. Mode is safe to pass precisely because it cannot widen who the run
acts on — it only decides whether step 3 is reached.

**Say which source the mode came from** — the passed instruction or this block —
in the log on the first iteration and in the report, beside the mode itself.
That is the same requirement as echoing the values and exists for the same
reason: otherwise a run whose mode did not come from this file is invisible
afterwards, and a later reader finds a block that disagrees with what happened
and no way to tell which was wrong.

A passed mode is subject to the same stop rule as a written one: **a value you
do not recognise stops the run and asks**, whichever way it arrived. A passed
mode that *contradicts* the block is not a conflict to stop on — the pass wins,
per the paragraph above — but say both in the report.

### Scope for tonight

Selection is governed by [Choosing work](#choosing-work) under Standing policy,
and does not change run to run. Use this section only to *narrow* it — a subset
of tickets, an area to avoid — never to restate or relax the gate. If there is
nothing to narrow, say so and leave it at that.

**In `review-only` mode this whole subsection does not apply.** A run with no
ticket queue is not a finished run, it is a run that was never going to do
ticket work; it stops on the condition in [Mode](#mode) instead.

The stop rule that would otherwise fire — *if nothing carries the label, stop the
loop* — is amended where it lives, in [Choosing work](#choosing-work), not
disabled from here. Turning off a Standing policy rule from a section the next
operator rewrites is the thing this section is forbidden from doing.

### Environment notes for this run

- Production is the AWS box (`DEPLOY_AWS.md`); Render is retired.
- `claude-review.yml` is **disabled**, so nothing reviews PRs automatically.

---

## Standing policy

### Choosing work

Work issues carrying the **`overnight-ok`** label:

```
gh issue list --state open --label overnight-ok --json number,title,labels
```

That label means a human has judged the ticket safe to implement unattended —
well-specified, no design or legal decision, no production data, no credentials.
It is the selection gate. **Do not take an issue that does not carry it**,
however appealing it looks; if you think one deserves it, argue for it in the
report instead of taking it.

**Nor one carrying `hold` or `in-progress`.** `hold` is a human parking it;
`in-progress` is a live claim — this run's, a person's, or an earlier run's
[too recent to release](RULES.md#stale-claims). See [Claims](RULES.md#claims).

**Nor one an open PR already closes** (CF-562). Its work is in that PR, whatever
labels the issue carries, and the issue stays open until the PR merges. Read
GitHub's own parse of the closing keywords, not the PR bodies:

```
gh pr list --state open --limit 100 --json closingIssuesReferences \
  --jq '.[].closingIssuesReferences[].number' | sort -un
```

**Nor one this run has already released without a PR.** It was dropped for a
reason its `released:` comment gives, and nothing about the reason changes by
the next lap; selecting it again only spends another planner on the same
answer. The log's `released:` lines are the list.

**Except a ticket released because its area was held** (CF-563): that reason
does change. It is eligible again once none of the files its last plan listed
— still in the log — is held; check that against [the
areas](RULES.md#the-wip-limit-and-areas) before spending a planner on it. The
holder being released is not the test: a ticket is released when its PR opens,
and the PR then holds the same files.

Work highest priority first (`P0` > `P1` > `P2` > unlabelled), taking tickets
while [the WIP limit](RULES.md#the-wip-limit-and-areas) has room — each one
goes through [Working a ticket](TICKETS.md#working-a-ticket). If a ticket turns out to need a decision after all, say so in the
log, drop it, and move on — do not guess.

If nothing carries the label, or everything that does is done, **stop the loop**.

**In `review-only` mode this rule does not apply.** That mode never reaches step
3, so an empty ticket queue says nothing about whether there is work: a night
with no `overnight-ok` issue is a perfectly ordinary night for reviewing a
backlog of PRs. Stopping on it would end the run before it reviewed anything,
which is the opposite of the mode's purpose. `review-only` stops on the
condition in [Mode](#mode) instead.

These are rules, not scope, which is why they live here: an operator rewriting
"This run" for tonight would otherwise discard the safety gate along with last
night's ticket list.

### First: establish what you can actually do

Before relying on any capability, check it, and record the result in the log in
one block. The first run discovered three gaps separately, mid-work.

- **The API credential and its ceiling** — the first thing to check, because
  every other check and every lap spends it, and a run that discovers the
  ceiling by hitting it has already wasted the night. Log the identity and the
  budget:

  ```
  gh api user --jq .login
  gh api -i repos/ClipFarmVB/ClipFarm 2>&1 \
    | grep -i '^x-\(ratelimit-\(limit\|remaining\|resource\)\|oauth-scopes\)'
  ```

  **Read the headers, not `gh api rate_limit`.** That endpoint has been observed
  reporting `used: 0` while the headers on the very same requests moved — in a
  cloud session (five requests, headers `13` → `14987` remaining) and on an
  ordinary 5000-limit token locally (three requests, headers `118` → `120`
  used). Two environments, two credential types, same disagreement, so do not
  reach for it in either and do not treat its silence as headroom. A run that
  logs its figure has recorded a number that cannot go down.

  **`X-OAuth-Scopes` identifies the credential; the ceiling does not.** Empty
  means an App installation token — what a cloud session's egress proxy injects
  — and a populated list means a user token (PAT or `gh auth login`). The number
  is corroboration at best: an App on a small org gets 5000 and an Enterprise
  Cloud user token gets 15000, so reading the tier backwards from the limit is
  wrong in both directions. Limits are per credential, so concurrent runs on one
  divide it — another reason [not to start a second run while one is
  live](#what-it-may-push-to-and-what-follows-from-that).

  **What this check does not cover, stated because it is easy to over-read.**
  `X-RateLimit-Resource` says which bucket the number describes, and for every
  command in this brief it is `core`. GraphQL has its own budget, and secondary
  limits (concurrency, points per minute) are reported by neither the headers
  nor `rate_limit`. So a healthy `core` reading is not a healthy API: a run can
  log 14000 remaining and still be refused on the next GraphQL call. Log the
  resource next to the numbers so the reading cannot later be mistaken for a
  statement about the whole API, and treat a GraphQL rate-limit refusal as its
  own fact — it is the third cause under **Projects v2**, the next check in this
  list, and the report bullet that check feeds.
- **Projects v2** — `gh project item-list 1 --owner ClipFarmVB --format json`.
  Two different things stop this, and they want different answers in the report.

  **In a cloud session it cannot work at all.** Projects v2 is GraphQL-only, and
  GraphQL is refused outright there — *"GitHub GraphQL is not available from
  Claude Code sessions; use the REST API"*, returned by the proxy rather than by
  GitHub, so no credential and no scope changes it. Locally it is the `project`
  token scope, which is often absent.

  **And a third cause that looks like neither: GraphQL refused as
  rate-limited.** GraphQL's budget is separate from `core`, so this happens
  while every number the check above logged still reads healthy. Read the error
  rather than inferring from the numbers — a run that assumes the scope is
  missing reports the wrong remedy to the wrong person, and the numbers in its
  own report appear to contradict it.

  None of the three gates any work, and none stops cards reaching the board —
  see below. They only affect *editing* the board: without it you cannot remove
  the report issue or change a field. Note which of the three you hit, and carry
  on. Nothing in selection reads the board: work comes from the `overnight-ok`
  label and the open-PR list, both REST.
- **`gh` itself** — `gh --version`. Every command here is written in `gh` and
  some environments have none of it. That is an expected case, not a blocker:
  see [What a non-`gh` tool must provide](REVIEW.md#what-a-non-gh-tool-must-provide),
  and name the tool you used in the report.
- **Docker** — `docker info`. If absent, the local stack and the eval harness
  cannot run at all.
- **The claim labels** (CF-562) — `in-progress` and `hold` must exist before
  anything is claimed:

  ```
  gh api --paginate repos/ClipFarmVB/ClipFarm/labels --jq '.[].name' | grep -xE 'in-progress|hold'
  ```

  Two lines back means both exist. Both commands are REST, so they work where
  GraphQL is refused — see **Projects v2** below. A missing one is created, not worked around —
  `gh issue edit --add-label` against a label that does not exist fails, and a
  claim that lands as a comment with no label is invisible to every query that
  reads labels:

  ```
  gh api -X POST repos/ClipFarmVB/ClipFarm/labels -f name=in-progress -f color=fef2c0 \
    -f description="Claimed by the overnight loop; see docs/overnight/RULES.md#claims"
  gh api -X POST repos/ClipFarmVB/ClipFarm/labels -f name=hold -f color=cccccc \
    -f description="A human parked this; the overnight loop leaves it alone"
  ```
- **Subagents, and whether they get their own worktree** (CF-561). Dispatch one
  throwaway background subagent with worktree isolation. Have it run these and
  report each output verbatim, plus whether anything prompted for permission:

  ```
  git rev-parse --show-toplevel
  git rev-parse --path-format=absolute --git-common-dir
  git remote get-url origin
  gh api user --jq .login
  git push --dry-run origin HEAD:refs/heads/overnight-probe
  ```

  Run the middle two here as well, and compare. Three distinct gaps, and they
  want different answers.

  **A permission prompt stalls an unattended run on the first one.** Subagents do
  not reliably inherit this session's permission mode, so a run that never
  checked discovers this when a lap hangs with nobody watching. Stop and name the
  commands that prompted.

  **No worktree means no parallelism.** The toplevel matching this session's is
  the tell. Run one subagent at a time, log it, and say so in the report —
  [dispatching](RULES.md#dispatching-subagents) explains why the degraded mode is
  correct rather than a workaround. Do not raise the count on the assumption that
  isolation is probably working; two subagents in one checkout fail silently, so
  there is nothing to notice afterwards.

  **A worktree of the wrong repository is worse than none, and a differing path
  does not rule it out.** The harness makes worktrees of the repository the
  *session* was started in, which need not be this one. Found on 2026-09-27: a
  session started in an older checkout of this project handed its subagents
  worktrees of `Ollienel777/ClipFarm` while the work was in `ClipFarmVB/ClipFarm`.
  The paths differed, so a check on the path alone passed. Each subagent would
  then have reviewed or built against another codebase and reported nothing
  odd, because from inside it everything is consistent. **The subagent's
  `--git-common-dir` must equal this session's, and so must its origin** — a
  linked worktree of this repository reports this repository's `.git` as its
  common directory, and nothing else does. If either differs, stop: the fix is
  starting the run from this repository's root, which
  [dispatching](RULES.md#dispatching-subagents) already requires, and nothing
  inside the run can repair it.

  **Implementers and fixers push from subagents** (CF-563), so their push has to
  work there too. The dry-run above contacts the remote with the subagent's
  credentials and creates nothing — checked on 2026-09-27: no ref appeared. A
  prompt or a refusal on it stalls every implementer at its last step; stop and
  name it.

  **Planners spawn subagents of their own**, for the cross-check, so have the
  probe spawn one child with worktree isolation and report the child's
  `--git-common-dir`. Checked on 2026-09-27: it works, and the child's worktree
  lands beside the parent's rather than inside it.

  **Log `git config core.hooksPath` here too.** Relative `.hooks` is right. An
  absolute path makes every worktree's commit run this checkout's copy of the
  hook, which by its own comment then skips the api tests in a worktree whose
  tree it does not recognise — so an implementer's commit hook can pass having
  run less than it appears to. The gate each implementer runs explicitly is what
  counts; name an absolute path in the report so the operator can fix it, and do
  not change it from here.
- **`gh` against this repo** — `gh api repos/ClipFarmVB/ClipFarm --jq .full_name`.
  Every command in this document is written for `gh`, and each was verified
  against this repo in the exact form given. A cloud runner may have no `gh`
  credentials at all — the first unattended run got 403 on every repo endpoint
  with GraphQL disabled, and did the whole night through MCP tools instead.
  **That works, and is not a reason to stop.** But say in the report which tool
  you actually used. The data requirements a non-`gh` tool must meet are written
  against that answer — they are in [what a non-`gh` tool must
  provide](REVIEW.md#what-a-non-gh-tool-must-provide), under
  "these commands are specifications", not in the bullet below this one.
- **Gate tool versions** — read the versions `ci.yml` installs and compare with
  what is installed here. `requirements-tooling.txt` is pinned, so there is a
  version to match; install that file rather than `pip install ruff mypy pytest`,
  and report the versions you actually ran either way.
- **A Postgres for the api suite** — `pg_isready -h localhost -p 5432`, which is
  where `api/tests/_pg.py` probes. Without one the api suite still passes:
  **8 skipped, exit 0**, the CF-184 advisory-lock and post-visibility tests
  silently absent. That is the one capability gap on this list which does not
  announce itself — everything else here fails loudly when missing, so a run
  that skips this probe reports a green gate it did not run. If there is no
  cluster, say so in the report and treat every api-suite result as eight tests
  short. If yours is elsewhere, set `LOCK_TEST_DATABASE_URL` to it; `_pg.py`
  takes a set value **unprobed**, so an unreachable one turns four of those
  eight skips into hard errors and the exit non-zero — the other four still
  skip. `build` runs meet this again in the gate list — see [Working a
  ticket](TICKETS.md#working-a-ticket), which carries the counts for all three
  states — but this list runs in `review-only` too, where the gate list is
  never reached.

State every gap in the report. A capability you assumed and did not have is the
most expensive kind of surprise in an unattended run.
