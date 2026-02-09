# Obsidian MCP Server for Claude Code

An [MCP (Model Context Protocol)](https://modelcontextprotocol.io/) server that gives Claude Code direct read/write access to your [Obsidian](https://obsidian.md/) vault. No Obsidian plugins required — it works directly with the vault's markdown files on disk.

## Features

| Tool | Description |
|---|---|
| `read_note` | Read a note's markdown content and YAML frontmatter |
| `write_note` | Create or overwrite a note (with optional frontmatter) |
| `append_to_note` | Append content to an existing note |
| `delete_note` | Delete a note from the vault |
| `search_notes` | Full-text regex search across all notes with context |
| `list_notes` | List all notes (or a subdirectory) with metadata |
| `get_tags` | List all tags in the vault with counts |
| `find_notes_by_tag` | Find notes by tag (inline `#tags` and frontmatter) |

## Quick Start

### 1. Add to Claude Code (one command)

```bash
claude mcp add obsidian -s user -- npx obsidian-mcp-server /path/to/your/vault
```

Replace `/path/to/your/vault` with the absolute path to your Obsidian vault directory.

### 2. Or install locally

```bash
# Clone and build
git clone https://github.com/iamthenightfly/Claude-Code.git
cd Claude-Code
npm install
npm run build

# Add to Claude Code
claude mcp add obsidian -s user -- node /path/to/Claude-Code/dist/index.js /path/to/your/vault
```

### 3. Or use the project-level config

Add a `.mcp.json` file to any project where you want Obsidian access:

```json
{
  "mcpServers": {
    "obsidian": {
      "command": "node",
      "args": ["/path/to/Claude-Code/dist/index.js", "/path/to/your/vault"]
    }
  }
}
```

## Usage Examples

Once connected, Claude Code can interact with your vault naturally:

- **"Read my meeting notes from today"** — reads and summarizes a note
- **"Search my vault for anything about project X"** — full-text search
- **"Create a new note in Projects/ summarizing this conversation"** — writes a note
- **"What tags do I use most?"** — lists all tags with counts
- **"Append today's progress to my project log"** — appends to an existing note
- **"Find all notes tagged #research"** — tag-based filtering

## How It Works

```
Claude Code  ←→  MCP (stdio)  ←→  obsidian-mcp-server  ←→  Vault files on disk
```

The server reads and writes markdown files directly from your vault directory. It:

- Parses YAML frontmatter using [gray-matter](https://github.com/jonschlinkert/gray-matter)
- Extracts inline `#tags` and frontmatter `tags:` fields
- Skips hidden directories (`.obsidian`, `.trash`, etc.)
- Prevents path traversal outside the vault
- Requires no Obsidian plugins and works whether Obsidian is open or not

## Requirements

- Node.js 18+
- Claude Code CLI
- An Obsidian vault (any directory of markdown files works)

## Development

```bash
npm install
npm run build        # Compile TypeScript
npm run dev          # Watch mode
npm start -- /path/to/vault   # Run directly
```

## Security Notes

- The server has full read/write access to the specified vault directory
- Path traversal outside the vault is blocked
- No network requests are made — all operations are local filesystem only
- Back up your vault before connecting any automated tool

## License

MIT
