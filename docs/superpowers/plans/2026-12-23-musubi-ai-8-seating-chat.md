# Musubi AI, build 4: the seating chat

Status: outline

Issue: englishstreetventures/osn#3017 · Epic: englishstreetventures/osn#2770

Needs its own spec first. The issue holds what it must do and what counts as done.

**Scope:** Turn a sentence into rules the host can see and change. The solver seats people; the model never does. The answer says who moved and which rule could not be met.

**Files:** the seating solver and its page in `cire/host`, `cire/api/src/services/`, `musubi/ai/src/features.ts`.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- The epic's shared rules: an empty field beats a guess, nothing the model wrote is saved until accepted, and no feature asks for or adds dietary needs.
- Its spec lists exactly what is sent, and picks the model by a test on real-looking inputs.

**Order:** after 5.

**Waits on the owner:** guest names in what is sent (englishstreetventures/osn#2774); a rendered design.
