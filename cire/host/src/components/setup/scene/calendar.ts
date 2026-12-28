const TABLE = `
WWPPPSSSAAAW AD AF AL AM AT AX AZ BA BE BG BM BT BY CA CH CN CY CZ DE DK DZ EE EG ES FI FO FR GB GE GG GI GL GR HR HU IE IL IM IQ IR IS IT JE JO JP KG KP KR KW KZ LB LI LT LU LV LY MA MC MD ME MK MN MT NL NO NP PK PL PM PS PT RO RS RU SE SI SJ SK SM SY TJ TM TN TR UA US UZ VA XK
SSAAAWWWPPPS AR AU BW CL FK LS NF NZ PN PY SZ UY ZA
CCHHHMMMMFFC IN
RRRRDDDDDDRR ID
DDDDRRRRRRDD VN MX
DDDDRRRRRRRD DO
DDDRRRRRRRRD JM
KKTTRRRRRRKK TH
CCCGGHHHHNNC AE
ddddddddrrrr AW LK
dddddddrrrrr TC
ddddddrrrrdd CV MR
ddddddrrrrrd GU MP
ddddddrrrrrr AG AI BL DM GP KN MF MS SX VG VI
dddddrrrrddd BF ER ML NE SD TD
dddddrrrrrdd GM GN GW SN
dddddrrrrrrd BB BZ GD LC MH MQ VC
dddddrrrrrrr PH TT
ddddrrrrrddd BD HK LA MO TW
ddddrrrrrrdd BJ CF CU GT KH LR MM NG SL SS SV TG VE
ddddrrrrrrrd BS CR HN KY NI PA PR
ddddrrrrrrrr MV PW
dddrddrrrddd DJ
dddrrddddrrd SO
dddrrddrrrrd UG
dddrrrrrdddd GY
dddrrrrrrddd YE
dddrrrrrrrdd CI CM CO ET GH
dddrrrrrrrrd FM HT
ddrrdddddrrr CG
ddrrrddddrrr KE
ddrrrdddrrrd GQ
ddrrrrrddddd SR
rddddddddrrr BN MY SG
rdddddddrrrr BQ CW
rrrddddddddr MG
rrrdddddddrr BO MZ NA WS ZM ZW
rrrrdddddddr CK FJ KM MU MW NC NR NU PG RE SB SH TK TO TV VU WF YT
rrrrddddddrr AO AS BR CX PE PF SC TL TZ
rrrrdddddrrr BI GA RW ST
rrrrddddrrrr CD
rrrrrrdddddd EC
rrrrrrdddddr CC KI
rrrrrrrddddr GF
ccchhhhhhhcc BH EH OM QA SA`;
const SOUTH = new Set(
  `AO AR AS AU BI BO BR BW CC CD CG CK CL CX EC FJ FK ID KE KM LS MG MU MW MZ NA NC NF NR NU NZ PE PF PG PN PY RE RW SB SC SH SZ TK TL TO TV
TZ UY VU WF WS YT ZA ZM ZW`.split(/\s+/),
);

/** The table's rows: twelve letters, January to December, and the countries whose year they are. */
export const rowsOfYears = (): { row: string; countries: string[] }[] =>
  TABLE.trim()
    .split("\n")
    .map((line) => {
      const [row, ...countries] = line.split(" ");
      return { row: row!, countries };
    });

const ROW = new Map(
  rowsOfYears().flatMap(({ row, countries }) =>
    countries.map((country) => [country, row] as const),
  ),
);

/**
 * A country's year: its twelve letters, then "+" where the sun is highest in
 * June and "-" where it is highest in December. "open" is the year of somebody
 * who has not said where they are.
 *
 * A capital is a season with a name a couple there would use, checked by hand:
 * W winter, P spring, S summer, A autumn; R rainy, D dry; M the monsoon, F the
 * months after it; C a mild winter, G a desert spring, H a hot summer, N a
 * desert autumn; K the cool season, T the hot season. A small letter only
 * colours the desk, and the page names no season: r and d come from thirty
 * years of rainfall (`scripts/setup-scene/climate-rows.ts`), c and h are the
 * mild and hot halves of a desert year. Checking a country's names means moving
 * it to a row of capitals.
 */
export type Year = string;

/** The year of a country, by its ISO code, or of nowhere in particular. */
export const yearOf = (country: string | null): Year => {
  const row = country && ROW.get(country);
  return row ? row + (SOUTH.has(country) ? "-" : "+") : "open";
};

/** Winter, spring, summer and autumn, as against a year of rain or heat. */
export const fourSeasons = (year: Year): boolean => /^[WPSA]{12}/.test(year);

const NAMES = new Map([
  ["W", "Winter"],
  ["P", "Spring"],
  ["S", "Summer"],
  ["A", "Autumn"],
  ["C", "Winter"],
  ["G", "Spring"],
  ["H", "Summer"],
  ["N", "Autumn"],
  ["R", "Rainy season"],
  ["D", "Dry season"],
  ["M", "Monsoon season"],
  ["F", "After the monsoon"],
  ["K", "Cool season"],
  ["T", "Hot season"],
]);
const FALL = new Set(["US", "CA"]);
/** What a couple would call that month (0 to 11) where they are based, or null where nobody has checked the name. */
export function seasonOf(country: string, month: number): string | null {
  const name = NAMES.get(ROW.get(country)?.[month] ?? "") ?? null;
  return name === "Autumn" && FALL.has(country) ? "Fall" : name;
}
