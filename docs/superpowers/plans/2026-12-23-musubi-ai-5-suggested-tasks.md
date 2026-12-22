# Musubi AI, build 4: suggested checklist tasks

Status: outline

Issue: englishstreetventures/osn#3014 · Epic: englishstreetventures/osn#2770

Needs its own spec first. The issue holds what it must do and what counts as done.

**Scope:** On the checklist, suggest tasks that fit this wedding, each with its reason. Nothing is added until accepted. Code works out every date.

**Files:** `cire/api/src/services/tasks.ts`, `cire/host/src/components/ChecklistView.tsx`, `musubi/ai/src/features.ts`.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- The epic's shared rules: an empty field beats a guess, nothing the model wrote is saved until accepted, and no feature asks for or adds dietary needs.
- Its spec lists exactly what is sent, and picks the model by a test on real-looking inputs.

**Order:** first of the five; after phase 2.

**Waits on the owner:** which wedding facts are sent (englishstreetventures/osn#2774).
