# Musubi AI, build 4: guest and event import

Status: outline

Issue: englishstreetventures/osn#3015 · Epic: englishstreetventures/osn#2770

Needs its own spec first. The issue holds what it must do and what counts as done.

**Scope:** Match a spreadsheet's column headings to Cire's fields, and read a pasted event description into a draft. A guest list written as free text is left out, because it can hold dietary needs.

**Files:** `cire/api/src/services/import.ts`, `cire/host/src/`, `musubi/ai/src/features.ts`.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- The epic's shared rules: an empty field beats a guess, nothing the model wrote is saved until accepted, and no feature asks for or adds dietary needs.
- Its spec lists exactly what is sent, and picks the model by a test on real-looking inputs.

**Order:** after 5, in any order with 7 and 8.

**Waits on the owner:** the data rules (englishstreetventures/osn#2774).
