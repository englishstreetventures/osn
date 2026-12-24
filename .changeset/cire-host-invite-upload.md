---
"@cire/host": patch
---

An image upload in the invite builder updates the page from the upload's answer, and reloads the invite when that answer is not a customisation.

While a picture uploads, its picker, crop and remove buttons wait, and a line says it is saving. When changes are saved at the same time, the builder reads the invite again once they have all answered, so it shows what was saved.
