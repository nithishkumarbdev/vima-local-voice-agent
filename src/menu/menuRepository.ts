import { readFileSync } from "node:fs";
import path from "node:path";
import type { MenuItem } from "../domain/menu.js";

/**
 * Loads data/menu.json once and exposes read-only lookup helpers. This is
 * the ONLY place menu data enters the system - every other module reaches
 * the menu through this repository, so grounding stays centralized and
 * auditable.
 */
export class MenuRepository {
  private readonly items: readonly MenuItem[];

  constructor(menuPath: string = path.join(process.cwd(), "data", "menu.json")) {
    const raw = readFileSync(menuPath, "utf-8");
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      throw new Error(`Menu file at ${menuPath} must contain a JSON array of items.`);
    }
    this.items = parsed as MenuItem[];
  }

  getAll(): readonly MenuItem[] {
    return this.items;
  }

  getById(itemId: string): MenuItem | undefined {
    return this.items.find((item) => item.id === itemId);
  }

  /**
   * Fuzzy, case-insensitive lookup by free text. Matches on:
   *  1. exact name match
   *  2. name contains the text, or text contains the name
   *  3. singular/plural tolerant match (strips trailing "s")
   * Returns every item that plausibly matches so the caller can decide
   * whether the match is unambiguous.
   */
  findByText(rawText: string): MenuItem[] {
    const needle = normalize(rawText);
    if (needle.length === 0) return [];

    const exact = this.items.filter((item) => normalize(item.name) === needle);
    if (exact.length > 0) return exact;

    const partial = this.items.filter((item) => {
      const name = normalize(item.name);
      return name.includes(needle) || needle.includes(name);
    });
    if (partial.length > 0) return partial;

    const desingularized = needle.endsWith("s") ? needle.slice(0, -1) : `${needle}s`;
    return this.items.filter((item) => {
      const name = normalize(item.name);
      return name.includes(desingularized) || desingularized.includes(name);
    });
  }

  getByCategory(category: MenuItem["category"]): MenuItem[] {
    return this.items.filter((item) => item.category === category);
  }

  getAlternatives(item: MenuItem): MenuItem[] {
    return item.alternativeItemIds
      .map((id) => this.getById(id))
      .filter((candidate): candidate is MenuItem => candidate !== undefined);
  }
}

function normalize(text: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ");
}
