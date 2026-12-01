---
"@shared/toast": patch
"@musubi/social": patch
"@pulse/web": patch
---

Toasts draw their tone marks and close cross as inline SVG, not font characters. Success, error and info stand on a filled disc in the tone's colour with a check, a cross or an "i" cut out of it; warning on a filled triangle with an "!"; loading is a faint ring with an arc turning about its own centre. Each mark is 1.15em and sits centred on the message's first line. Two new names, `--toast-mark-warn` and `--toast-mark-warn-ink`, let an app give warning's triangle its own fill and paint its "!": Musubi and Pulse set an amber fill with a dark "!" in their light themes.
