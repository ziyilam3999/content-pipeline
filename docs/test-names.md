# test names: a base jest test that is gone has to be named

A builder can rename an existing jest case while a ticket does not allow it, and only the review sees it. Two
checks refuse that now:

- the bw gate `test-names` (`gates/test-names.sh`), which reads the removals the ticket names;
- the GitHub workflow `test-names` (`.github/workflows/test-names.yml`), which reads the removals the PR body names.

Both run one tool, `tools/testNames.ts`. It reads the test sources with the TypeScript compiler and lists the
names from what is written there. No jest run is behind a name: a test that is skipped, or fails, is listed the
same way.

## What a test id is

An id is `<file path>::<12 hex>`.

- The file path is the repo-relative path of a tracked `*.test.ts` file, as `git ls-files` prints it.
- The hex is the first 12 signs of sha256 over the describe titles, then the test title, joined by ` > `.
- A title that is a string literal counts as its value: `'x'` and `"x"` are the same title.
- Any other first argument counts as its source text, as written: a template literal, a variable, an `.each`
  format string. A change to that text is a new name.
- The call form is not part of the id: `it(`, `test(`, `it.skip(`, `it.each(`, `test.concurrent.each(` with the
  same title inside the same describe chain give one id.

A test path that holds whitespace, a control character or more than 286 bytes makes the tool fail closed: such a
path could not be named, the engine refuses an id over 300 bytes.

Two limits come from reading the source:

- a helper that wraps `test()` gives one id per call site of the helper, whatever names it builds at run time;
- an `.each` row added to or dropped from its table does not change the id;
- an alias of `it` or `test` (such as `posixIt`, `maybeIt`, `itPosix`) produces no id: write `it(` and skip
  inside the body when a case must not run somewhere;
- the titles are joined by ` > ` before the hash, so a describe title that itself holds ` > ` gives the id of
  the deeper chain it reads like (`describe("a > b")` with test `c`, and `a` > `b` > `c`).

## How to get an id

    npx tsx tools/testNames.ts list [--rev <commit>]

It prints one line per test of the folder (or of a commit): the id, a tab, the readable `describe > title`.
Find the line of the test, then copy the id before the tab.

## The two classes

Base and head are compared as multisets: a base id held twice and once at the head is lost once.

- `lost-test`: a base id is gone at the head and is not named. The line holds the id and its readable title.
- `named-not-removed`: a named id is not lost. The name is wrong, or the test is still there.

A named id covers each lost copy of that id. A file that moves takes its ids with it: all the tests of a moved
file are lost under the old path.

## How a ticket names a removal

    bw new --removed-test "<id> -- <reason>"

The gate `test-names` gets the ids of the ticket's `removed_tests` and compares the base commit with the head.
It fails closed when `HARNESS_GATE_BASE`, `HARNESS_GATE_HEAD` or `HARNESS_GATE_REMOVED_TESTS` is unset or bad,
when `node_modules` holds no `typescript` or `tsx` (the gate does not install), when a list cannot be read, and
when the base list holds no test.

## How a PR names a removal

A body line of this form, one per removed test:

    Removed-test: <id> -- <reason>

Other body lines are prose and are not read. A `Removed-test:` line without ` -- ` makes the check fail, and the
message quotes that line. The workflow runs on `opened`, `synchronize`, `reopened` and `edited` events, so an
edit of the body runs it again. The base is the merge base of the PR and master: a test added on master since
the branch left is not lost.

## The three modes of the tool

    npx tsx tools/testNames.ts list [--rev <commit>]
    npx tsx tools/testNames.ts check --base <commit>
    npx tsx tools/testNames.ts check-pr --base <commit>

`check` is the gate's mode: the named ids come from `HARNESS_GATE_REMOVED_TESTS`, newline joined (set, may be
empty). `check-pr` is the workflow's mode: the named ids come from `Removed-test:` lines of `TEST_NAMES_PR_BODY`,
and the base is the merge base of the given commit and HEAD. Both exit 0 when each base test is kept or named,
and 1 with the class lines otherwise.
