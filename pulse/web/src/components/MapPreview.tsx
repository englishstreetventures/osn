import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import type * as Leaflet from "leaflet";
import { onCleanup, onSettled, Show } from "solid-js";

/**
 * Read-only map preview for the event detail page. Uses Leaflet + OSM tiles
 * (no API key required, no third-party JS bundle requirements).
 *
 * Falls back to a text "location" card when coordinates are missing.
 *
 * Leaflet (~150KB + CSS) is loaded via a dynamic `await import`
 * inside `onSettled` rather than a top-level import, so events without
 * coordinates never pay for the chunk and the home feed never fetches
 * it at all (route-level splitting in `App.tsx` handles the home case).
 */
export function MapPreview(props: {
  latitude: number | null;
  longitude: number | null;
  label?: string | null;
}) {
  let mapEl: HTMLDivElement | undefined;
  let map: Leaflet.Map | undefined;

  onSettled(() => {
    void draw();
  });

  async function draw() {
    if (!mapEl || props.latitude == null || props.longitude == null) return;
    const [{ default: L }] = await Promise.all([
      import("leaflet"),
      import("leaflet/dist/leaflet.css"),
    ]);
    if (!mapEl) return;
    map = L.map(mapEl, {
      center: [props.latitude, props.longitude],
      zoom: 15,
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: false,
      dragging: true,
    });
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);
    L.marker([props.latitude, props.longitude]).addTo(map);
  }

  onCleanup(() => {
    map?.remove();
  });

  async function findDirections() {
    if (props.latitude == null || props.longitude == null) return;
    const url = `https://maps.apple.com/?daddr=${encodeURIComponent(
      `${props.latitude},${props.longitude}`,
    )}`;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  return (
    <Show
      when={props.latitude != null && props.longitude != null}
      fallback={
        <Show when={props.label}>
          <Card padding="sm">
            <p class="text-foreground text-sm font-medium">Location</p>
            <p class="text-muted-foreground text-sm">{props.label}</p>
          </Card>
        </Show>
      }
    >
      <Card class="overflow-hidden">
        <div ref={mapEl} class="h-48 w-full" />
        <div class="flex items-center justify-between gap-3 p-3">
          <Show when={props.label}>
            <p class="text-muted-foreground truncate text-xs">{props.label}</p>
          </Show>
          <Button size="sm" onClick={findDirections} class="shrink-0">
            Find directions
          </Button>
        </div>
      </Card>
    </Show>
  );
}
