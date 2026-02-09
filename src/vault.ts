import fs from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";

export interface NoteMetadata {
  title: string;
  relativePath: string;
  frontmatter: Record<string, unknown>;
  tags: string[];
  lastModified: string;
  size: number;
}

export interface SearchResult {
  relativePath: string;
  lineNumber: number;
  lineContent: string;
  context: string;
}

/**
 * Provides read/write/search operations on an Obsidian vault directory.
 */
export class ObsidianVault {
  constructor(public readonly vaultPath: string) {}

  /** Resolve a relative vault path to an absolute path, ensuring it stays inside the vault. */
  private resolve(relativePath: string): string {
    const resolved = path.resolve(this.vaultPath, relativePath);
    if (!resolved.startsWith(this.vaultPath)) {
      throw new Error("Path traversal outside vault is not allowed");
    }
    return resolved;
  }

  /** Check that the vault directory exists. */
  async validate(): Promise<void> {
    const stat = await fs.stat(this.vaultPath);
    if (!stat.isDirectory()) {
      throw new Error(`Vault path is not a directory: ${this.vaultPath}`);
    }
  }

  /** Read a note and return its content and parsed frontmatter. */
  async readNote(
    relativePath: string
  ): Promise<{ content: string; frontmatter: Record<string, unknown> }> {
    const absPath = this.resolve(relativePath);
    const raw = await fs.readFile(absPath, "utf-8");
    const { content, data } = matter(raw);
    return { content, frontmatter: data };
  }

  /** Write or update a note. Creates parent directories if needed. */
  async writeNote(
    relativePath: string,
    content: string,
    frontmatter?: Record<string, unknown>
  ): Promise<void> {
    const absPath = this.resolve(relativePath);
    await fs.mkdir(path.dirname(absPath), { recursive: true });

    let output: string;
    if (frontmatter && Object.keys(frontmatter).length > 0) {
      output = matter.stringify(content, frontmatter);
    } else {
      output = content;
    }

    await fs.writeFile(absPath, output, "utf-8");
  }

  /** Append content to an existing note. */
  async appendToNote(
    relativePath: string,
    contentToAppend: string
  ): Promise<void> {
    const absPath = this.resolve(relativePath);
    const existing = await fs.readFile(absPath, "utf-8");
    await fs.writeFile(absPath, existing + "\n" + contentToAppend, "utf-8");
  }

  /** Delete a note from the vault. */
  async deleteNote(relativePath: string): Promise<void> {
    const absPath = this.resolve(relativePath);
    await fs.unlink(absPath);
  }

  /** List all markdown files in the vault, optionally filtered by a subdirectory. */
  async listNotes(subdir?: string): Promise<NoteMetadata[]> {
    const baseDir = subdir ? this.resolve(subdir) : this.vaultPath;
    const notes: NoteMetadata[] = [];
    await this.walkDir(baseDir, notes);
    return notes;
  }

  private async walkDir(dir: string, results: NoteMetadata[]): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      // Skip hidden directories (.obsidian, .trash, etc.)
      if (entry.name.startsWith(".")) continue;

      if (entry.isDirectory()) {
        await this.walkDir(fullPath, results);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        try {
          const stat = await fs.stat(fullPath);
          const raw = await fs.readFile(fullPath, "utf-8");
          const { data } = matter(raw);

          const relativePath = path.relative(this.vaultPath, fullPath);
          const tags = this.extractTags(raw, data);

          results.push({
            title: data.title || path.basename(entry.name, ".md"),
            relativePath,
            frontmatter: data,
            tags,
            lastModified: stat.mtime.toISOString(),
            size: stat.size,
          });
        } catch {
          // Skip files that can't be read/parsed
        }
      }
    }
  }

  /** Search note contents for a regex or literal pattern. */
  async searchNotes(
    pattern: string,
    options?: { caseSensitive?: boolean; maxResults?: number }
  ): Promise<SearchResult[]> {
    const flags = options?.caseSensitive ? "g" : "gi";
    const regex = new RegExp(pattern, flags);
    const maxResults = options?.maxResults ?? 50;

    const results: SearchResult[] = [];
    await this.searchDir(this.vaultPath, regex, maxResults, results);
    return results;
  }

  private async searchDir(
    dir: string,
    regex: RegExp,
    maxResults: number,
    results: SearchResult[]
  ): Promise<void> {
    if (results.length >= maxResults) return;

    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (results.length >= maxResults) return;

      const fullPath = path.join(dir, entry.name);
      if (entry.name.startsWith(".")) continue;

      if (entry.isDirectory()) {
        await this.searchDir(fullPath, regex, maxResults, results);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        try {
          const content = await fs.readFile(fullPath, "utf-8");
          const lines = content.split("\n");
          for (let i = 0; i < lines.length; i++) {
            if (results.length >= maxResults) return;
            if (regex.test(lines[i])) {
              const contextStart = Math.max(0, i - 2);
              const contextEnd = Math.min(lines.length - 1, i + 2);
              results.push({
                relativePath: path.relative(this.vaultPath, fullPath),
                lineNumber: i + 1,
                lineContent: lines[i],
                context: lines.slice(contextStart, contextEnd + 1).join("\n"),
              });
            }
            regex.lastIndex = 0; // reset regex state
          }
        } catch {
          // Skip unreadable files
        }
      }
    }
  }

  /** Collect all unique tags from the vault. */
  async getAllTags(): Promise<Map<string, number>> {
    const tagCounts = new Map<string, number>();
    const notes = await this.listNotes();
    for (const note of notes) {
      for (const tag of note.tags) {
        tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
      }
    }
    return tagCounts;
  }

  /** Find all notes that contain a specific tag. */
  async findNotesByTag(tag: string): Promise<NoteMetadata[]> {
    const normalizedTag = tag.startsWith("#") ? tag.slice(1) : tag;
    const notes = await this.listNotes();
    return notes.filter((n) =>
      n.tags.some((t) => t.toLowerCase() === normalizedTag.toLowerCase())
    );
  }

  /** Extract tags from inline #tags and frontmatter tags field. */
  private extractTags(
    content: string,
    frontmatter: Record<string, unknown>
  ): string[] {
    const tags = new Set<string>();

    // Inline tags: #tag-name (not inside code blocks)
    const inlineTagRegex = /(?:^|\s)#([a-zA-Z][\w/-]*)/g;
    let match;
    while ((match = inlineTagRegex.exec(content)) !== null) {
      tags.add(match[1]);
    }

    // Frontmatter tags
    if (Array.isArray(frontmatter.tags)) {
      for (const tag of frontmatter.tags) {
        if (typeof tag === "string") {
          tags.add(tag.startsWith("#") ? tag.slice(1) : tag);
        }
      }
    } else if (typeof frontmatter.tags === "string") {
      for (const tag of frontmatter.tags.split(",")) {
        tags.add(tag.trim());
      }
    }

    return [...tags];
  }
}
