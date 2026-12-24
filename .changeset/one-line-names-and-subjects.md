---
"@cire/api": patch
"@shared/email": patch
---

A wedding's name is stored on one line, and every email's subject is one line: line breaks and control characters become a space, and the characters that reorder text or take up no room are removed. The joiners that emoji and some scripts need stay. A new name must show at least one character; a name already stored never stops another setting from saving.
