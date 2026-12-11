---
"@shared/ui": patch
---

A dragged `Dialog` sheet no longer writes `animation-duration` on its panel or scrim; the spring's length goes only into `transition-duration`, which the exit hold waits on. The exit hold's TSDoc says it counts CSS transitions as well as CSS animations. Tests catch the sheet's moves by `transitionrun`, and hold that a closing sheet stays on the page until its slide or fade has ended.
