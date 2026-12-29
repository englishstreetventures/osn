# The list of towns

What the event form's city search reads. The host portal's build cuts `cities.tsv.gz` into small files with `cityFiles` (`../src/cities.ts`).

| File              | What it holds                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `cities.tsv.gz`   | One town a line: name, country (ISO 3166 code), region, IANA time zone. The rows of `more-cities.tsv` first, then GeoNames' towns, most people first. `scripts/make-cities.ts` writes it                                 |
| `more-cities.tsv` | Our own rows, in the same four columns: names GeoNames does not use (Bombay, Firenze) or puts second in a double name (Vitoria, for `Gasteiz / Vitoria`), and places it does not list (Bali, Santorini). Written by hand |

## Source and licence

[GeoNames](https://www.geonames.org/), the files `cities1000.zip` and `admin1CodesASCII.txt` from <https://download.geonames.org/export/dump/>, fetched on 2026-12-26. The data is under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), which asks for a credit where the names are used: the field's hint says "City names from GeoNames."

## What was changed

- Left out: towns that are gone (feature codes `PPLW`, `PPLQ`, `PPLH`, `PPLCH`); towns in a country `COUNTRY_CODES` does not hold; names with no letter from `a` to `z` and no digit once accents are gone. Parts of a town (`PPLX`) stay: Australia's suburbs are listed that way.
- Left out: a row whose name is a note of GeoNames' own or damaged text: one that holds `?`, a web address, `DUPLICATE` or `(historical)`, that is only `Ninguno` ("none") beside a note, or whose bracket never closes. Other names in round brackets stay, since those tell towns apart (`Frankfurt (Oder)`).
- Cut: a note in square brackets at the end of a name, as in `Cartagena [Fraccionamiento]`.
- Left out: every column but the name, the country, the region's name and the time zone. A second town with the same four is dropped.
- Added: the rows of `more-cities.tsv`.

## Making it again

Put `cities1000.txt` and `admin1CodesASCII.txt` in one folder outside the repository, then:

```bash
bun run --cwd cire/places make:cities <folder>
bun run fmt
bun run --cwd cire/places test:run
```

It writes `cities.tsv.gz` and `src/city-keys.ts`. The same input gives the same bytes. To add a place, add a line to `more-cities.tsv` and run it again. A town of ours must not have the name and country of one GeoNames lists, as `foldCity` writes the name; a test checks that.
