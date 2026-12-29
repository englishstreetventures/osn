import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";

import { cityFiles } from "@cire/places/cities";
import type { APIRoute, GetStaticPaths } from "astro";

export const prerender = true;

let made: Map<string, string> | undefined;

function files(): Map<string, string> {
  if (made) return made;
  const list = createRequire(import.meta.url).resolve("@cire/places/data/cities.tsv.gz");
  made = cityFiles(gunzipSync(readFileSync(list)).toString("utf8"));
  return made;
}

export const getStaticPaths: GetStaticPaths = () =>
  Array.from(files().keys(), (key) => ({ params: { key } }));

/** One file of the list of towns, `/cities/ja.json`: read by `lib/city-search.ts`,
 *  and after a build by `scripts/check-cities.ts`. */
export const GET: APIRoute = ({ params }) =>
  new Response(files().get(params.key!), { headers: { "content-type": "application/json" } });
