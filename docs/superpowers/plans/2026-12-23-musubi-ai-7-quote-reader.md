# Musubi AI, build 4: the vendor quote reader

Status: outline

Issue: englishstreetventures/osn#3016 · Epic: englishstreetventures/osn#2770

Needs its own spec first. The issue holds what it must do and what counts as done.

**Scope:** Read a vendor's quote or contract into price, deposits, due dates and what is included, for the host to check and accept. Its spec sets how a file's highest cost is worked out, since bytes do not bound a PDF's tokens.

**Files:** `cire/api/src/services/vendors.ts`, `cire/host/src/components/VendorsView.tsx`, `musubi/ai/src/{features,price}.ts`.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- The epic's shared rules: an empty field beats a guess, nothing the model wrote is saved until accepted, and no feature asks for or adds dietary needs.
- Its spec lists exactly what is sent, and picks the model by a test on real-looking inputs.

**Order:** after 5; updating an existing budget line needs englishstreetventures/osn#1401.

**Waits on the owner:** sending a third party's contract to the provider (englishstreetventures/osn#2774).
