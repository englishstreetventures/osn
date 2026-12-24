---
"@cire/host": patch
---

An image upload in the invite builder updates the page from the upload's answer, and reloads the invite when that answer is not a customisation.

While a picture uploads, its picker, crop and remove buttons wait, and a line says it is saving. When changes are saved at the same time, the builder reads the invite again after they have all answered, and the page can be edited and saved while it reads. If that read fails, the next change reads the invite again.

The lines that say a picture is being saved or looked for, in the invite builder and on the gift list, are status regions that stay in place while they are silent.
