# Musubi AI, build 4: the one command box

Status: outline

Issue: englishstreetventures/osn#3018 · Epic: englishstreetventures/osn#2770

Needs its own spec first. The issue holds what it must do and what counts as done.

**Scope:** One box that turns a sentence into a change shown for approval, or takes the person to the right screen. It reuses the actions features 5 to 8 have made safe.

**Files:** `cire/host/src/`, `cire/api/src/services/`, `musubi/ai/src/features.ts`.

**Global Constraints**
- Everything in phase 1's Global Constraints that names data, money or the provider key still holds.
- The epic's shared rules: an empty field beats a guess, nothing the model wrote is saved until accepted, and no feature asks for or adds dietary needs.
- Its spec lists exactly what is sent, and picks the model by a test on real-looking inputs.

**Order:** last.

**Waits on the owner:** where the box sits, from rendered options.
