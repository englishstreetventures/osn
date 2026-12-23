# The setup scene's sources

The pictures and the season table behind `src/components/setup/scene/`. Nothing the app builds imports this folder.

- `bun cire/host/scripts/setup-scene/bake.ts [folder]` draws every picture in Chromium and writes `scene/pictures/*.webp` and `scene/widths.json`. Run it after changing anything in `bake/`, or a scatter in `scene/catalogue.ts`; on unchanged sources it writes the same bytes.
- `bun cire/host/scripts/setup-scene/climate-rows.ts` prints the rainy and dry months of every warm country, as rows for the table in `scene/calendar.ts`. It reads two rainfall records from the World Bank's Climate Change Knowledge Portal (CRU TS 4.07 and ERA5, monthly means over 1991 to 2020). The table differs from it for Palau and Singapore, which share a neighbour's row.
