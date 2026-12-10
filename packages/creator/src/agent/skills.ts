import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

export interface CreatorSkillEntry {
  readonly name: string;
  readonly relativePath: string;
  readonly description: string;
}

export async function listCreatorSkills(skillsRoot: string): Promise<CreatorSkillEntry[]> {
  const entries: CreatorSkillEntry[] = [];
  for (const entry of await readdir(skillsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const relativePath = `${entry.name}/SKILL.md`;
    try {
      const content = await readFile(path.join(skillsRoot, entry.name, "SKILL.md"), "utf8");
      const description = /^description:\s*(.+)$/mu.exec(content)?.[1]?.trim() ?? "";
      entries.push({ name: entry.name, relativePath, description });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  entries.sort((left, right) => left.name.localeCompare(right.name));
  return entries;
}
