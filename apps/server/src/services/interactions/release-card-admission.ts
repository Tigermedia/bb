import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";

export interface ReleaseCardScope {
  repository: string;
  number: number;
  head: string;
}

export interface ReleaseCardAdmission {
  projectId: string;
  repositories: ReadonlySet<string>;
  currentHead(scope: ReleaseCardScope): Promise<string | null>;
}

const releasePrompt =
  /^Approve merge and release of ([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+) PR #([1-9][0-9]*) at exact head ([0-9a-f]{40})\?$/;

const fixedQuestions = z.object({
  questions: z.tuple([
    z.object({
      prompt: z.string(),
      shortLabel: z.literal("Release approval"),
      multiSelect: z.literal(false),
      options: z.tuple([
        z.object({
          label: z.literal("Approve (Recommended)"),
          description: z.literal(
            "Approve only this exact repository, pull request, and head.",
          ),
          preview: z.undefined().optional(),
        }),
        z.object({
          label: z.literal("Hold"),
          description: z.literal(
            "Keep the release prepared. Do not merge or install it.",
          ),
          preview: z.undefined().optional(),
        }),
      ]),
    }),
  ]),
});

export function releaseCardScope(payload: unknown): ReleaseCardScope | null {
  const parsed = fixedQuestions.safeParse(payload);
  if (!parsed.success) return null;
  const match = releasePrompt.exec(parsed.data.questions[0].prompt);
  if (!match) return null;
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number)) return null;
  return { repository: match[1]!.toLowerCase(), number, head: match[3]! };
}

const githubPullRequest = z.object({
  state: z.literal("OPEN"),
  headRefOid: z.string().regex(/^[0-9a-f]{40}$/),
});

export function configuredReleaseCardAdmission(): ReleaseCardAdmission | null {
  const projectId = process.env.BB_RELEASE_CARD_PROJECT?.trim();
  const repositories = new Set(
    (process.env.BB_RELEASE_CARD_REPOS ?? "")
      .split(",")
      .map((repo) => repo.trim().toLowerCase())
      .filter(Boolean),
  );
  if (!projectId || !repositories.size) return null;
  return {
    projectId,
    repositories,
    async currentHead(scope) {
      try {
        const { stdout } = await promisify(execFile)(
          "gh",
          [
            "pr",
            "view",
            String(scope.number),
            "--repo",
            `github.com/${scope.repository}`,
            "--json",
            "state,headRefOid",
          ],
          { timeout: 5000, maxBuffer: 4096 },
        );
        const parsed = githubPullRequest.safeParse(JSON.parse(stdout));
        return parsed.success ? parsed.data.headRefOid : null;
      } catch {
        return null;
      }
    },
  };
}

export class ReleaseCardAdmissionConflict extends Error {
  constructor(
    message: string,
    readonly duplicate = false,
  ) {
    super(message);
  }
}
