interface EdgeGeo {
  city?: string;
  region?: string;
  regionCode?: string;
  country?: string;
}

function illustrativeCount(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 20 + (Math.abs(h) % 160);
}

export function geoResponse(cf: EdgeGeo | undefined): Response {
  const geo = cf ?? {};
  const city = geo.city ?? null;
  const region = geo.region ?? null;
  const country = geo.country ?? null;

  const place = region ?? city ?? country ?? null;

  const body = {
    city,
    region,
    regionCode: geo.regionCode ?? null,
    country,
    count: place ? illustrativeCount(place) : null,
  };

  return new Response(JSON.stringify(body), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "private, max-age=300",
    },
  });
}
