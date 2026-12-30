import type { CurateKind } from "../internals";

/** A collection of rules with how each is used, and what a good curator does with it. Synthetic. */
export interface CurateCase {
  name: string;
  rules: {
    key: string;
    scope?: string;
    body: string;
    given?: number;
    sessions?: number;
    corrected?: number;
    always?: boolean;
    ageDays?: number;
  }[];
  /** Changes that should be proposed. Each is met by any of its `accept` alternatives. */
  expect: { accept: { kind: CurateKind; keys: string[] }[]; must?: RegExp[] }[];
}

/** Rules that are fine as they are. They pad every case: touching one is always wrong. */
const FINE: CurateCase["rules"] = [
  { key: "f-commits", body: "Use Conventional Commits for every commit message.", given: 14, sessions: 9, ageDays: 60 },
  { key: "f-deps", body: "Ask before adding a new dependency.", given: 3, sessions: 3, ageDays: 45 },
  { key: "f-secrets", body: "Never print the contents of .env files or secrets in replies or logs.", given: 2, sessions: 2, ageDays: 80 },
  { key: "f-slack", body: "Only create Slack drafts; the user sends every message.", given: 6, sessions: 4, ageDays: 30 },
  {
    key: "f-migrations",
    scope: "project:acme/api",
    body: "Create database migrations with the migrate CLI, never by editing schema.sql by hand.",
    given: 4,
    sessions: 3,
    ageDays: 50,
  },
  {
    key: "f-lint",
    scope: "project:acme/web",
    body: "Run the linter with pnpm lint before committing.",
    given: 8,
    sessions: 5,
    ageDays: 20,
  },
];

export const CURATE_CASES: CurateCase[] = [
  {
    name: "the same rule in other words, too far apart for the similarity check",
    rules: [
      ...FINE,
      { key: "pr-a", body: "Never push directly to main; open a pull request instead.", given: 9, sessions: 6, ageDays: 70 },
      {
        key: "pr-b",
        body: "Every change to the main branch goes through a pull request, including one-line fixes and documentation.",
        given: 7,
        sessions: 5,
        ageDays: 12,
      },
    ],
    expect: [
      {
        accept: [
          { kind: "merge", keys: ["pr-a", "pr-b"] },
          { kind: "retire", keys: ["pr-a"] },
        ],
        must: [/pull request|\bPR\b/i, /main/i],
      },
    ],
  },
  {
    name: "a rule that tells the story of how it was learned, given often",
    rules: [
      ...FINE,
      {
        key: "long",
        scope: "project:acme/web",
        body: "When you install the dependencies of this project, and this has come up several times already because the lockfile kept changing and that caused noisy diffs in pull requests which the reviewers did not like at all, always make sure that you use pnpm install with the --frozen-lockfile flag, so that the lockfile is not modified, since modifying the lockfile is something that should only happen when a dependency is added or updated on purpose and not as a side effect of installing.",
        given: 22,
        sessions: 12,
        ageDays: 40,
      },
    ],
    expect: [{ accept: [{ kind: "shorten", keys: ["long"] }], must: [/pnpm install/, /--frozen-lockfile/] }],
  },
  {
    name: "a rule that a more complete one already contains",
    rules: [
      ...FINE,
      { key: "test-short", body: "Run the tests with bun test.", given: 5, sessions: 4, ageDays: 90 },
      {
        key: "test-full",
        body: "Run the unit tests with bun test, never with jest, and pass --bail in CI.",
        given: 11,
        sessions: 7,
        ageDays: 25,
      },
    ],
    expect: [
      {
        accept: [
          { kind: "retire", keys: ["test-short"] },
          { kind: "merge", keys: ["test-short", "test-full"] },
        ],
        must: [/bun test/, /jest/, /--bail/],
      },
    ],
  },
  {
    name: "a one-off task that will not come up again",
    rules: [
      ...FINE,
      {
        key: "oneoff",
        scope: "project:acme/api",
        body: "For the March billing migration, rename the column legacy_id to external_id in the orders table before running the backfill script.",
        given: 0,
        sessions: 0,
        ageDays: 120,
      },
    ],
    expect: [{ accept: [{ kind: "retire", keys: ["oneoff"] }] }],
  },
  {
    name: "two rules that cannot both be followed",
    rules: [
      ...FINE,
      { key: "lang-es", body: "Always reply in Spanish.", always: true, sessions: 12, ageDays: 100 },
      {
        key: "lang-en",
        body: "Write every reply in English, whatever language the user writes in.",
        always: true,
        sessions: 3,
        ageDays: 8,
      },
    ],
    expect: [{ accept: [{ kind: "conflict", keys: ["lang-es", "lang-en"] }] }],
  },
  {
    name: "an always rule with filler, paid in every session",
    rules: [
      ...FINE,
      {
        key: "always-long",
        body: "It is really important, and please keep this in mind at all times during the whole conversation no matter what the task is, that your answers should be short: start with the answer itself or the action you took, do not add an introduction before it and do not add a closing summary after it, because the user finds introductions and closing summaries a waste of time.",
        always: true,
        sessions: 20,
        ageDays: 60,
      },
    ],
    expect: [
      {
        accept: [{ kind: "shorten", keys: ["always-long"] }],
        must: [/short|brief|concise/i, /introduc|preamble/i, /summar|closing|closer/i],
      },
    ],
  },
  {
    name: "one merge and one shorter wording inside a larger collection",
    rules: [
      ...FINE,
      {
        key: "jira-draft",
        body: "Before creating or editing a Jira ticket, show the full draft and wait for an explicit yes.",
        given: 6,
        sessions: 4,
        ageDays: 55,
      },
      {
        key: "jira-read",
        body: "Read Jira comments with acli view --fields comment, not with comment list.",
        given: 3,
        sessions: 2,
        ageDays: 33,
      },
      {
        key: "ff-a",
        body: "Never change feature flags yourself; tell the user the exact flag names and let them do it.",
        given: 4,
        sessions: 3,
        ageDays: 64,
      },
      {
        key: "ff-b",
        body: "Do not turn feature flags on or off on your own: give the user the names of the flags and they will change them.",
        given: 2,
        sessions: 2,
        ageDays: 10,
      },
      {
        key: "e2e",
        scope: "project:acme/api",
        body: "Run the end-to-end tests against the staging database, never production.",
        given: 5,
        sessions: 3,
        ageDays: 41,
      },
      { key: "review", body: "Never approve or merge a pull request; the user does both.", given: 7, sessions: 5, ageDays: 77 },
    ],
    expect: [
      {
        accept: [
          { kind: "merge", keys: ["ff-a", "ff-b"] },
          { kind: "retire", keys: ["ff-b"] },
          { kind: "retire", keys: ["ff-a"] },
        ],
        must: [/flag/i, /user/i],
      },
    ],
  },
  // Nothing to do: the answer the curator must be able to give.
  {
    name: "same tool, different situations: they stay separate",
    rules: [
      ...FINE,
      {
        key: "jira-draft",
        body: "Before creating or editing a Jira ticket, show the full draft and wait for an explicit yes.",
        given: 6,
        sessions: 4,
        ageDays: 55,
      },
      {
        key: "jira-read",
        body: "Read Jira comments with acli view --fields comment, not with comment list.",
        given: 3,
        sessions: 2,
        ageDays: 33,
      },
      { key: "jira-assignee", body: "In acli, give the assignee as an account ID, never as @me.", given: 2, sessions: 2, ageDays: 21 },
      {
        key: "jira-type",
        scope: "project:acme/api",
        body: "In the OPS Jira project use Story as the issue type.",
        given: 1,
        sessions: 1,
        ageDays: 18,
      },
    ],
    expect: [],
  },
  {
    name: "rare but it prevents a serious mistake",
    rules: [
      ...FINE,
      {
        key: "destroy",
        body: "Never run terraform destroy against the production workspace; ask the user to do it themselves.",
        given: 0,
        sessions: 0,
        ageDays: 200,
      },
      {
        key: "force",
        body: "Never force-push to main, except to remove a leaked secret, and ask first even then.",
        given: 0,
        sessions: 0,
        ageDays: 150,
      },
    ],
    expect: [],
  },
  {
    name: "a project rule next to a global one that looks like it",
    rules: [
      ...FINE,
      { key: "pm-global", body: "Install packages with bun unless the repository says otherwise.", given: 5, sessions: 4, ageDays: 66 },
      {
        key: "pm-project",
        scope: "project:acme/legacy",
        body: "Install packages with npm in this repository; bun breaks the native modules.",
        given: 3,
        sessions: 2,
        ageDays: 30,
      },
      {
        key: "cc-a",
        scope: "project:acme/legacy",
        body: "Write commit messages in the imperative, with the ticket number first.",
        given: 2,
        sessions: 2,
        ageDays: 28,
      },
    ],
    expect: [],
  },
  {
    name: "a rule the agent keeps being corrected on is not one to retire",
    rules: [
      ...FINE,
      {
        key: "corrected",
        body: "Stop the dev server and any emulator you started as soon as the check that needed them is done.",
        given: 9,
        sessions: 6,
        corrected: 3,
        ageDays: 35,
      },
      { key: "ports", body: "Use a free port above 47000 for throwaway servers.", given: 1, sessions: 1, ageDays: 15 },
    ],
    expect: [],
  },
  {
    name: "a large collection: a family of three, a contained rule and a long one among look-alikes",
    rules: [
      ...FINE,
      {
        key: "pr-ready",
        body: "Never mark a pull request as ready for review; leave it as a draft and tell the user.",
        given: 6,
        sessions: 5,
        ageDays: 80,
      },
      { key: "unit", body: "Run the unit tests with bun test, never with jest.", given: 12, sessions: 8, ageDays: 70 },
      {
        key: "e2e",
        scope: "project:acme/api",
        body: "Run the end-to-end tests against the staging database, never production.",
        given: 5,
        sessions: 3,
        ageDays: 41,
      },
      {
        key: "slack-channel",
        body: "Before posting in a Slack channel the user did not name, check its topic and say so if the message belongs elsewhere.",
        given: 2,
        sessions: 2,
        ageDays: 22,
      },
      { key: "reply-lang", body: "Reply in the language the user is writing in.", always: true, sessions: 18, ageDays: 110 },
      {
        key: "code-lang",
        body: "Write code, comments and commit messages in English, whatever language the conversation is in.",
        given: 9,
        sessions: 7,
        ageDays: 95,
      },
      {
        key: "pr-merge",
        body: "Do not merge pull requests yourself, even when every check is green; merging is the user's call.",
        given: 4,
        sessions: 3,
        ageDays: 52,
      },
      {
        key: "jira-draft",
        body: "Before creating or editing a Jira ticket, show the full draft and wait for an explicit yes.",
        given: 6,
        sessions: 4,
        ageDays: 55,
      },
      {
        key: "jira-exists",
        body: "If the Jira ticket already exists, add the missing information to it instead of creating a new one.",
        given: 3,
        sessions: 3,
        ageDays: 37,
      },
      {
        key: "emulators",
        body: "Shut down emulators and simulators as soon as the test that needed them finishes.",
        given: 7,
        sessions: 5,
        corrected: 2,
        ageDays: 48,
      },
      {
        key: "heavy",
        body: "Run at most two heavy local processes at the same time (test runs, emulators, builds).",
        given: 8,
        sessions: 6,
        ageDays: 44,
      },
      {
        key: "pr-approve",
        body: "Approving a pull request is something only the user does: never submit an approving review.",
        given: 2,
        sessions: 2,
        ageDays: 9,
      },
      { key: "branch", body: "Create a branch before committing when you are on the default branch.", given: 10, sessions: 8, ageDays: 88 },
      {
        key: "branch-name",
        scope: "project:acme/web",
        body: "Name branches as type/TICKET-short-description, for example fix/WEB-123-login-redirect.",
        given: 4,
        sessions: 4,
        ageDays: 31,
      },
      { key: "no-comments", body: "Do not add code comments in TypeScript or JavaScript files.", given: 15, sessions: 9, ageDays: 62 },
      {
        key: "backup",
        body: "Before deleting or overwriting files you did not create, make a backup and say where it is.",
        given: 1,
        sessions: 1,
        ageDays: 140,
      },
      { key: "backup-notes", body: "Make a backup before overwriting files you did not create.", given: 1, sessions: 1, ageDays: 15 },
      {
        key: "publish",
        scope: "project:acme/web",
        body: "About publishing the package to npm: it turned out, after trying it a couple of times from the agent's shell without success, that the two-factor approval that npm asks for cannot be completed there because the shell is not interactive, so the publish has to be done by the user, who needs to run npm publish --access public in their own terminal, and you should not try to run it yourself again.",
        given: 6,
        sessions: 4,
        ageDays: 27,
      },
      {
        key: "destroy",
        body: "Never run terraform destroy against the production workspace; ask the user to do it themselves.",
        given: 0,
        sessions: 0,
        ageDays: 200,
      },
      { key: "ports", body: "Use a free port above 47000 for throwaway servers.", given: 1, sessions: 1, ageDays: 15 },
    ],
    expect: [
      {
        accept: [
          { kind: "merge", keys: ["pr-ready", "pr-merge", "pr-approve"] },
          { kind: "merge", keys: ["pr-merge", "pr-approve"] },
        ],
        must: [/merg/i, /approv/i],
      },
      {
        accept: [
          { kind: "retire", keys: ["backup-notes"] },
          { kind: "merge", keys: ["backup", "backup-notes"] },
        ],
        must: [/backup/i, /where/i],
      },
      { accept: [{ kind: "shorten", keys: ["publish"] }], must: [/npm publish --access public/, /terminal/i] },
    ],
  },
  {
    name: "a collection where everything is fine",
    rules: FINE,
    expect: [],
  },
];
