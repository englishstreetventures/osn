import type {
  Story,
  StoryEntry,
  StoryExport,
  StoryLayout,
  StoryMeta,
  StoryModule,
} from "./types.ts";

const modules = import.meta.glob<StoryModule>([
  "../stories/**/*.story.tsx",
  "../../../../osn/*/src/**/*.story.tsx",
  "../../../../pulse/*/src/**/*.story.tsx",
  "../../../../cire/*/src/**/*.story.tsx",
  "../../../../zap/*/src/**/*.story.tsx",
  "../../../../shared/*/src/**/*.story.tsx",
]);

/** A file that threw on import. Surfaced in the sidebar, not swallowed. */
export interface LoadFailure {
  file: string;
  error: string;
}

export interface Registry {
  entries: StoryEntry[];
  failures: LoadFailure[];
}

/**
 * `../../../../shared/ui/src/ui/button.story.tsx` → `shared/ui/ui/button`
 * `../stories/three-cube.story.tsx`                       → `lab/three-cube`
 *
 * The `/src/` segment carries no information a reader of the sidebar wants,
 * so it goes; the workspace prefix stays because that is the part that says
 * where the component actually lives.
 */
export function titleFromPath(path: string): string {
  return path
    .replace(/^(\.\.\/)+/, "")
    .replace(/\.story\.[jt]sx?$/, "")
    .replace("/src/", "/")
    .replace(/^stories\//, "lab/");
}

function toStory(value: StoryExport | StoryMeta | undefined): Story | undefined {
  if (typeof value === "function") return { render: value };
  if (value && "render" in value) return value;
  return undefined;
}

/**
 * Loads every story module in parallel. A file that fails to import becomes a
 * `LoadFailure` rather than taking the whole lab down with it — a half-written
 * spike is the normal state of this directory.
 */
export async function loadRegistry(): Promise<Registry> {
  const entries: StoryEntry[] = [];
  const failures: LoadFailure[] = [];

  await Promise.all(
    Object.entries(modules).map(async ([path, load]) => {
      let mod: StoryModule;
      try {
        mod = await load();
      } catch (error) {
        failures.push({
          file: path,
          error: error instanceof Error ? error.message : String(error),
        });
        return;
      }

      const meta = mod.meta ?? {};
      const title = meta.title ?? titleFromPath(path);

      for (const [exportName, value] of Object.entries(mod)) {
        if (exportName === "meta" || exportName === "default") continue;
        const story = toStory(value);
        if (!story) continue;

        const name = story.name ?? exportName;
        entries.push({
          id: `${title}/${exportName}`,
          title,
          name,
          file: path,
          story,
          layout: (story.layout ?? meta.layout ?? "centered") as StoryLayout,
          headless: meta.headless !== false,
        });
      }
    }),
  );

  const seen = new Map<string, number>();
  for (const entry of entries) {
    const count = seen.get(entry.id) ?? 0;
    seen.set(entry.id, count + 1);
    if (count > 0) entry.id = `${entry.id} (${entry.file})`;
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  failures.sort((a, b) => a.file.localeCompare(b.file));
  return { entries, failures };
}

/** How many story files exist at all — told to the user when none of them parse. */
export const storyFileCount = Object.keys(modules).length;
