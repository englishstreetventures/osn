import {
  type City,
  cityKey,
  foldCities,
  foldCity,
  type FoldedCity,
  readCityFile,
  searchCities,
} from "@cire/places/cities";
import type { Accessor, Setter } from "solid-js";

import { createSharedSignal } from "./shared-signal";

type FileState = "waiting" | "failed" | readonly FoldedCity[];

interface CityFile {
  state: Accessor<FileState>;
  setState: Setter<FileState>;
  askedFor: string;
  asking: boolean;
}

/** What a typed text finds. Only `ready` holds towns, and with none it means
 *  there is no such town. */
export type CityFind =
  | { status: "short" | "waiting" | "failed" }
  | { status: "ready"; cities: readonly City[] };

type HeldTowns =
  | { status: "short" | "waiting" | "failed" }
  | { status: "ready"; towns: readonly FoldedCity[] };

const FEWEST_LETTERS = 2;

const files = new Map<string, CityFile>();

const nameIn = (typed: string) => foldCity(typed.split(",")[0]!);

async function readFile(key: string, cache?: RequestCache): Promise<readonly FoldedCity[] | null> {
  try {
    const res = await fetch(`/cities/${key}.json`, cache && { cache });
    const cities = readCityFile(await res.json());
    return cities && foldCities(cities);
  } catch {
    return null;
  }
}

async function ask(key: string, file: CityFile, typed: string, cache?: RequestCache) {
  file.askedFor = typed;
  file.asking = true;
  const cities = await readFile(key, cache);
  file.asking = false;
  file.setState(cities ?? "failed");
}

function fileFor(key: string, typed: string): CityFile {
  const held = files.get(key);
  if (held) {
    if (held.state() === "failed" && !held.asking && held.askedFor !== typed) {
      void ask(key, held, typed, "reload");
    }
    return held;
  }
  const [state, setState] = createSharedSignal<FileState>("waiting");
  const file: CityFile = { state, setState, askedFor: typed, asking: false };
  files.set(key, file);
  void ask(key, file, typed);
  return file;
}

function townsFor(typed: string): HeldTowns {
  const name = nameIn(typed);
  const key = cityKey(name);
  if (key === null) {
    return name.length < FEWEST_LETTERS ? { status: "short" } : { status: "ready", towns: [] };
  }
  const state = fileFor(key, typed).state();
  return typeof state === "string" ? { status: state } : { status: "ready", towns: state };
}

/** What {@link findCities} says of a typed text, without searching for it. It
 *  asks for the file in the same way. */
export const cityStatus = (typed: string): CityFind["status"] => townsFor(typed).status;

/**
 * The towns a typed text finds, from the file its first letters name, which is
 * asked for on first need and kept while the page lives. Read it where Solid
 * tracks: it answers again when the file arrives. A file that fails is asked
 * for again at the next letter, and says `failed` until it is read. Nothing the
 * host types is sent, only the name of a file.
 */
export function findCities(typed: string): CityFind {
  const held = townsFor(typed);
  if (held.status !== "ready") return held;
  return { status: "ready", cities: searchCities(held.towns, typed) };
}

/** The one town whose whole name was typed, or null for none or several.
 *  "richmond, vic" is the whole name of one, and "st kilda" is Saint Kilda. */
export function cityCalled(typed: string): City | null {
  const found = findCities(typed);
  if (found.status !== "ready") return null;
  const name = nameIn(typed);
  const [first, second] = found.cities;
  const isWhole = (city: City | undefined) => city !== undefined && foldCity(city.name) === name;
  return first && isWhole(first) && !isWhole(second) ? first : null;
}

/** Ask again for the file a text needs, after it failed. */
export function retryCities(typed: string): void {
  const key = cityKey(nameIn(typed));
  const file = key === null ? undefined : files.get(key);
  if (key === null || !file || file.asking || file.state() !== "failed") return;
  file.setState("waiting");
  void ask(key, file, typed, "reload");
}

/** Test-only: forget every file, so each test asks afresh. */
export function __resetCityFiles(): void {
  files.clear();
}
