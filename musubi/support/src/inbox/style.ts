import { Hash } from "effect";

/** The inbox's stylesheet, served at `/style.css`. Its colours, type steps, corners and motion are `musubi/social/DESIGN.md`'s. */
export const STYLE = `:root {
  color-scheme: dark;
  --background: #1c1c1c;
  --foreground: #f2f2f2;
  --muted-foreground: #a3a3a3;
  --muted: #2b2b2b;
  --border: #333333;
  --input: #3a3a3a;
  --ring: #a3a3a3;
  --primary-foreground: #1c1c1c;
  --destructive: oklch(0.704 0.191 22.216);
  --destructive-foreground: #1c1c1c;
  --warn: oklch(80% 0.12 75);
  --press: 120ms cubic-bezier(0.22, 1, 0.36, 1);
  --fade: 150ms cubic-bezier(0.4, 0, 0.2, 1);
}
@media (prefers-color-scheme: light) {
  :root {
    color-scheme: light;
    --background: #ffffff;
    --foreground: #292929;
    --muted-foreground: #5d5d5d;
    --muted: #f4f4f4;
    --border: #ececec;
    --input: #e2e2e2;
    --ring: #5d5d5d;
    --primary-foreground: #ffffff;
    --destructive: oklch(0.577 0.245 27.325);
    --destructive-foreground: #ffffff;
    --warn: oklch(52% 0.12 75);
  }
}

*, ::before, ::after { box-sizing: border-box; }
html { -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }
body {
  margin: 0 auto;
  max-width: 672px;
  padding: 0 max(16px, env(safe-area-inset-right)) max(24px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left));
  background: var(--background);
  color: var(--foreground);
  font: 400 13px/18px -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "SF Pro", "Helvetica Neue", Helvetica, Arial, sans-serif;
  letter-spacing: -0.15px;
  overflow-wrap: anywhere;
}
h1, h2, h3, p, ul, ol, dl, dd { margin: 0; padding: 0; }
ul, ol { list-style: none; }
h1, h2, h3 { font-size: 14px; line-height: 20px; font-weight: 500; }
h1 { font-size: 24px; line-height: 30px; text-wrap: balance; }
a { color: inherit; }
time { font-variant-numeric: tabular-nums; }
:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }

body > header { display: flex; align-items: center; justify-content: space-between; gap: 16px; border-bottom: 1px solid var(--border); }
.name { font-size: 14px; line-height: 20px; font-weight: 500; }
nav { display: flex; gap: 20px; }
nav a {
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  height: 48px;
  padding-block: 2px;
  color: var(--muted-foreground);
  text-decoration: none;
  transition: color var(--fade);
}
nav a[aria-current] { padding-bottom: 0; border-bottom: 2px solid var(--foreground); color: var(--foreground); }

main { padding-top: 24px; }
main > * + * { margin-top: 12px; }
main > section { margin-top: 32px; }
section > * + * { margin-top: 12px; }
section > .rule { margin-top: 24px; }
main > .actions { margin-top: 20px; }
.meta { color: var(--muted-foreground); font-size: 12px; line-height: 16px; }
.quiet { color: var(--muted-foreground); }
.words { line-height: 1.65; white-space: pre-wrap; }
.well { padding: 12px; border-radius: 8px; background: var(--muted); }
.empty { padding: 64px 16px; border: 1px dashed var(--border); border-radius: 16px; color: var(--muted-foreground); text-align: center; }
.empty.list { padding-block: 48px; }
.failed { color: var(--destructive); }
#problem { display: flex; gap: 6px; width: fit-content; border-radius: 8px; color: var(--destructive); }
#problem:focus { outline: none; }
#problem svg { flex: none; width: 15px; height: 18px; }

.alert { position: relative; padding: 12px; border: 1px solid color-mix(in srgb, var(--warn) 40%, transparent); border-radius: 16px; background: color-mix(in srgb, var(--warn) 10%, var(--background)); }
.alert > * + * { margin-top: 4px; }
.alert > form { margin-top: 12px; }
.alert .meta { padding-inline-end: 32px; }
.alert .chevron { position: absolute; top: 50%; right: 12px; width: 20px; height: 20px; margin: -10px 0 0; color: var(--muted-foreground); transition: color var(--fade); }
.alerts > li + li { margin-top: 8px; }
.alerts h3, .alerts p { padding-inline-end: 32px; }

.rows > li { position: relative; isolation: isolate; padding: 16px 0; border-top: 1px solid var(--border); }
.rows > li:last-child { border-bottom: 1px solid var(--border); }
.rows > li > * + * { margin-top: 4px; }
.rows > li::before { content: ""; position: absolute; z-index: -1; inset: 4px -12px; border-radius: 8px; transition: background-color var(--fade); }
.rows .excerpt { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; line-height: 18px; }
.top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 16px; }
.whole { text-decoration: none; }
.whole::after { content: ""; position: absolute; inset: 0; border-radius: 16px; }
.rows .whole::after { inset: 4px -12px; border-radius: 8px; }
.whole:focus-visible { outline: none; }
.whole:focus-visible::after { outline: 2px solid var(--ring); outline-offset: 2px; }
.rows .whole:focus-visible::after { outline-offset: 0; }

.entries > li { padding: 16px 0; border-top: 1px solid var(--border); }
.entries > li:last-child { border-bottom: 1px solid var(--border); }
.entries > li > * + * { margin-top: 8px; }
.entries h3 { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; column-gap: 16px; }
.entries h3 time { color: var(--muted-foreground); font-size: 12px; line-height: 16px; font-weight: 400; }
.ours .words { color: var(--muted-foreground); }
.reference { display: inline-flex; align-items: center; min-width: 44px; min-height: 44px; margin-block: -12px; text-underline-offset: 2px; }

.facts { display: grid; grid-template-columns: minmax(0, 144px) minmax(0, 1fr); gap: 8px 16px; }
.facts dt { color: var(--muted-foreground); }
.facts a { display: inline-block; min-width: 44px; padding-block: 13px; margin-block: -13px; text-underline-offset: 2px; }
.status { font-weight: 500; }

label { display: block; margin-bottom: 6px; font-size: 14px; line-height: 20px; font-weight: 500; }
textarea, input:not([type="hidden"]) {
  display: block;
  width: 100%;
  min-height: 44px;
  margin: 0;
  padding: 11px 12px;
  border: 1px solid var(--foreground);
  border-radius: 8px;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  letter-spacing: inherit;
}
textarea { min-height: 184px; max-height: 70vh; field-sizing: content; resize: vertical; }
textarea[aria-invalid="true"], input[aria-invalid="true"] { border-color: var(--destructive); }
form #problem { margin-top: 6px; }
form .meta { margin-top: 6px; }
form .main { margin-top: 16px; }
.actions { display: flex; flex-wrap: wrap; gap: 8px; }
.find { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; }
.find > div { display: contents; }
.find label { grid-column: 1 / -1; }
.find input { grid-area: 2 / 1; }
.find #problem { grid-area: 3 / 1; }
.find .main { grid-area: 2 / 2; align-self: end; margin-top: 0; }

.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 8px 16px;
  border: 1px solid transparent;
  border-radius: 9999px;
  background: none;
  color: var(--foreground);
  font: inherit;
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  letter-spacing: inherit;
  text-decoration: none;
  cursor: pointer;
  transition: color var(--fade), background-color var(--fade), scale var(--press);
}
.main { padding-inline: 24px; background: var(--foreground); color: var(--primary-foreground); }
.outline { border-color: var(--input); background: var(--background); }
.danger { background: var(--destructive); color: var(--destructive-foreground); }
.ghost-danger { padding-inline: 0; border: 0; color: var(--muted-foreground); }
.actions:has(.ghost-danger) { column-gap: 24px; }

@media (hover: hover) {
  nav a:hover, .alert:hover .chevron { color: var(--foreground); }
  .rows > li:hover::before { background: var(--muted); }
  .main:hover { background: color-mix(in srgb, var(--foreground) 90%, transparent); }
  .danger:hover { background: color-mix(in srgb, var(--destructive) 90%, transparent); }
  .outline:hover { background: var(--muted); }
  .ghost-danger:hover { color: var(--destructive); }
}
.rows > li:active::before, .outline:active { background: var(--muted); }
.alert:active .chevron { color: var(--foreground); }
.ghost-danger:active { color: var(--destructive); }

@media (prefers-reduced-motion: no-preference) {
  .button:active { scale: 0.97; }
}
@media (min-width: 768px) {
  body { padding-inline: 32px; padding-bottom: 32px; }
  main { padding-top: 32px; }
}
@media (max-width: 767px) {
  textarea, input:not([type="hidden"]) { font-size: 16px; }
  .main { width: 100%; }
  .find, .find > div { display: block; }
  .find .main { margin-top: 16px; }
}
`;

const version = (Hash.string(STYLE) >>> 0).toString(16).padStart(8, "0");

/** The address every page links the stylesheet by. It holds a hash of the stylesheet, so a new one has a new address. */
export const STYLE_ADDRESS = `/style.css?v=${version}`;
