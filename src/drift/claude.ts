import Anthropic from "@anthropic-ai/sdk";
import type { ProposeDocUpdatesResult, TokenUsage } from "./types.js";

const TOOL_NAME = "propose_doc_updates";
const MODEL = "claude-sonnet-5";

// Edits are find-and-replace snippets, not whole files, so the output stays small.
const MAX_OUTPUT_TOKENS = 4000;

const EMPTY_RESULT: ProposeDocUpdatesResult = {
  needs_update: false,
  summary: "",
  findings: [],
  edits: [],
};

function isProposeDocUpdatesResult(value: unknown): value is ProposeDocUpdatesResult {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.needs_update === "boolean" &&
    typeof v.summary === "string" &&
    Array.isArray(v.findings) &&
    Array.isArray(v.edits)
  );
}

export async function proposeDocUpdates(params: {
  apiKey: string;
  systemPrompt: string;
  userContent: string;
}): Promise<{ result: ProposeDocUpdatesResult; usage: TokenUsage }> {
  const client = new Anthropic({ apiKey: params.apiKey });

  const response = await client.messages.create({
    model: MODEL,
    max_tokens: MAX_OUTPUT_TOKENS,
    thinking: { type: "disabled" },
    system: params.systemPrompt,
    messages: [{ role: "user", content: params.userContent }],
    tools: [
      {
        name: TOOL_NAME,
        description:
          "Report whether a pull request's change makes any OTHER doc page stale, which change caused each stale spot, and the find-and-replace edits that fix it.",
        strict: true,
        input_schema: {
          type: "object",
          properties: {
            needs_update: { type: "boolean" },
            summary: {
              type: "string",
              description:
                "Human-readable explanation for a reviewer. Format as one Markdown bullet (\"- \") per distinct finding or reasoning step, each on its own line - never a single dense paragraph.",
            },
            findings: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  changed_path: {
                    type: "string",
                    description: "The changed file in the pull request that caused the drift.",
                  },
                  changed_line: {
                    type: ["integer", "null"],
                    description:
                      "Line number, in the NEW version of changed_path, of the change that caused the drift. Use a line from the diff's + side. Null if no single line applies.",
                  },
                  stale_path: { type: "string", description: "The other page or nav config that is now stale." },
                  explanation: { type: "string", description: "One or two sentences on what is stale and why." },
                },
                required: ["changed_path", "changed_line", "stale_path", "explanation"],
                additionalProperties: false,
              },
            },
            edits: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  path: { type: "string", description: "Repo-relative path of the stale file, e.g. content/docs/configure.mdx" },
                  old_string: {
                    type: "string",
                    description:
                      "Exact text to replace, copied verbatim from the file. Must appear in the file exactly once, so include enough surrounding text to make it unique.",
                  },
                  new_string: { type: "string", description: "Replacement text." },
                },
                required: ["path", "old_string", "new_string"],
                additionalProperties: false,
              },
            },
          },
          required: ["needs_update", "summary", "findings", "edits"],
          additionalProperties: false,
        },
      },
    ],
    tool_choice: { type: "tool", name: TOOL_NAME },
  });

  const usage: TokenUsage = {
    inputTokens: response.usage.input_tokens,
    outputTokens: response.usage.output_tokens,
  };

  if (response.stop_reason === "refusal") {
    return { result: { ...EMPTY_RESULT, summary: "Claude declined to process this request (refusal)." }, usage };
  }

  const toolUse = response.content.find((block) => block.type === "tool_use");
  if (!toolUse || toolUse.type !== "tool_use" || !isProposeDocUpdatesResult(toolUse.input)) {
    throw new Error(`Expected a valid propose_doc_updates tool_use block, got stop_reason=${response.stop_reason}`);
  }

  return { result: toolUse.input, usage };
}
