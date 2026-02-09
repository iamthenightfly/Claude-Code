#!/usr/bin/env node

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import path from "node:path";
import { ObsidianVault } from "./vault.js";

const vaultPath = process.argv[2];
if (!vaultPath) {
  console.error(
    "Usage: obsidian-mcp-server <vault-path>\n\n" +
      "  vault-path  Absolute path to your Obsidian vault directory\n\n" +
      "Example:\n" +
      "  obsidian-mcp-server /Users/you/Documents/MyVault"
  );
  process.exit(1);
}

const resolvedVaultPath = path.resolve(vaultPath);
const vault = new ObsidianVault(resolvedVaultPath);

// Validate vault exists at startup
try {
  await vault.validate();
} catch (err) {
  console.error(`Error: Cannot access vault at ${resolvedVaultPath}`);
  console.error((err as Error).message);
  process.exit(1);
}

const server = new McpServer({
  name: "obsidian",
  version: "1.0.0",
});

// ── Tool: read_note ──────────────────────────────────────────────────────────

server.tool(
  "read_note",
  "Read a note from the Obsidian vault. Returns the markdown content and any YAML frontmatter.",
  {
    path: z
      .string()
      .describe(
        'Relative path to the note within the vault (e.g. "Projects/my-note.md")'
      ),
  },
  async ({ path: notePath }) => {
    try {
      const { content, frontmatter } = await vault.readNote(notePath);
      const result: Record<string, unknown> = { content };
      if (Object.keys(frontmatter).length > 0) {
        result.frontmatter = frontmatter;
      }
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error reading note: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: write_note ─────────────────────────────────────────────────────────

server.tool(
  "write_note",
  "Create or overwrite a note in the Obsidian vault. Supports optional YAML frontmatter.",
  {
    path: z
      .string()
      .describe(
        'Relative path for the note (e.g. "Daily/2025-02-09.md"). Parent directories are created automatically.'
      ),
    content: z.string().describe("Markdown content for the note body"),
    frontmatter: z
      .record(z.unknown())
      .optional()
      .describe(
        'Optional YAML frontmatter as key-value pairs (e.g. {"tags": ["project"], "status": "active"})'
      ),
  },
  async ({ path: notePath, content, frontmatter }) => {
    try {
      await vault.writeNote(notePath, content, frontmatter);
      return {
        content: [{ type: "text", text: `Note written: ${notePath}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error writing note: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: append_to_note ─────────────────────────────────────────────────────

server.tool(
  "append_to_note",
  "Append content to the end of an existing note. Useful for adding to daily notes, logs, or running lists.",
  {
    path: z.string().describe("Relative path to the existing note"),
    content: z.string().describe("Markdown content to append"),
  },
  async ({ path: notePath, content }) => {
    try {
      await vault.appendToNote(notePath, content);
      return {
        content: [{ type: "text", text: `Content appended to: ${notePath}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error appending to note: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: delete_note ────────────────────────────────────────────────────────

server.tool(
  "delete_note",
  "Delete a note from the Obsidian vault.",
  {
    path: z.string().describe("Relative path to the note to delete"),
  },
  async ({ path: notePath }) => {
    try {
      await vault.deleteNote(notePath);
      return {
        content: [{ type: "text", text: `Note deleted: ${notePath}` }],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error deleting note: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: search_notes ───────────────────────────────────────────────────────

server.tool(
  "search_notes",
  "Search all notes in the vault for a text pattern (supports regex). Returns matching lines with surrounding context.",
  {
    pattern: z
      .string()
      .describe(
        'Search pattern — plain text or regex (e.g. "TODO", "meeting.*2025")'
      ),
    case_sensitive: z
      .boolean()
      .optional()
      .default(false)
      .describe("Whether the search is case-sensitive (default: false)"),
    max_results: z
      .number()
      .optional()
      .default(50)
      .describe("Maximum number of results to return (default: 50)"),
  },
  async ({ pattern, case_sensitive, max_results }) => {
    try {
      const results = await vault.searchNotes(pattern, {
        caseSensitive: case_sensitive,
        maxResults: max_results,
      });

      if (results.length === 0) {
        return {
          content: [
            { type: "text", text: `No matches found for: ${pattern}` },
          ],
        };
      }

      const formatted = results.map(
        (r) =>
          `## ${r.relativePath}:${r.lineNumber}\n` +
          "```\n" +
          r.context +
          "\n```"
      );

      return {
        content: [
          {
            type: "text",
            text: `Found ${results.length} match(es) for "${pattern}":\n\n${formatted.join("\n\n")}`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error searching notes: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: list_notes ─────────────────────────────────────────────────────────

server.tool(
  "list_notes",
  "List all markdown notes in the vault or a subdirectory. Returns title, path, tags, and last-modified date for each note.",
  {
    directory: z
      .string()
      .optional()
      .describe(
        'Optional subdirectory to scope the listing (e.g. "Projects"). Omit to list the entire vault.'
      ),
  },
  async ({ directory }) => {
    try {
      const notes = await vault.listNotes(directory);

      if (notes.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: directory
                ? `No notes found in directory: ${directory}`
                : "No notes found in vault",
            },
          ],
        };
      }

      const summary = notes.map(
        (n) =>
          `- **${n.title}** — \`${n.relativePath}\`` +
          (n.tags.length > 0 ? ` [${n.tags.map((t) => `#${t}`).join(", ")}]` : "") +
          ` _(${n.lastModified.split("T")[0]})_`
      );

      return {
        content: [
          {
            type: "text",
            text: `${notes.length} note(s):\n\n${summary.join("\n")}`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error listing notes: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: get_tags ───────────────────────────────────────────────────────────

server.tool(
  "get_tags",
  "List all tags used across the vault with their occurrence counts.",
  {},
  async () => {
    try {
      const tagCounts = await vault.getAllTags();

      if (tagCounts.size === 0) {
        return {
          content: [{ type: "text", text: "No tags found in vault" }],
        };
      }

      const sorted = [...tagCounts.entries()].sort((a, b) => b[1] - a[1]);
      const formatted = sorted.map(([tag, count]) => `- #${tag} (${count})`);

      return {
        content: [
          {
            type: "text",
            text: `${tagCounts.size} unique tag(s):\n\n${formatted.join("\n")}`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error getting tags: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Tool: find_notes_by_tag ──────────────────────────────────────────────────

server.tool(
  "find_notes_by_tag",
  "Find all notes that contain a specific tag (checks both inline #tags and frontmatter tags).",
  {
    tag: z
      .string()
      .describe('Tag to search for (with or without the "#" prefix)'),
  },
  async ({ tag }) => {
    try {
      const notes = await vault.findNotesByTag(tag);

      if (notes.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No notes found with tag: #${tag.replace(/^#/, "")}`,
            },
          ],
        };
      }

      const formatted = notes.map(
        (n) => `- **${n.title}** — \`${n.relativePath}\``
      );

      return {
        content: [
          {
            type: "text",
            text: `${notes.length} note(s) tagged #${tag.replace(/^#/, "")}:\n\n${formatted.join("\n")}`,
          },
        ],
      };
    } catch (err) {
      return {
        content: [
          {
            type: "text",
            text: `Error finding notes by tag: ${(err as Error).message}`,
          },
        ],
        isError: true,
      };
    }
  }
);

// ── Resource: vault info ─────────────────────────────────────────────────────

server.resource("vault-info", "obsidian://vault-info", async (uri) => {
  const notes = await vault.listNotes();
  const tags = await vault.getAllTags();

  const info = {
    vaultPath: resolvedVaultPath,
    totalNotes: notes.length,
    totalTags: tags.size,
    topTags: [...tags.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([tag, count]) => ({ tag, count })),
  };

  return {
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(info, null, 2),
      },
    ],
  };
});

// ── Start server ─────────────────────────────────────────────────────────────

const transport = new StdioServerTransport();
await server.connect(transport);
