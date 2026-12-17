---
okf_version: "0.3"
title: M@S knowledge
description: Project decisions (ADRs), guidelines and specs of M@S (Merch at Scale), following Adobe-acom/core. Indexes list stable entries only; deprecated ones stay in their folders and point to their replacement.
domains:
  - name: content
    prefix: CONT
    description: How M@S content is structured, layered and varied in Odin under /content/dam/mas.
  - name: delivery
    prefix: DLV
    description: How fragments are served and cached by the fragment API.
  - name: localization
    prefix: LOC
    description: How M@S content is submitted to translation and rolled out to locales.
  - name: commerce
    prefix: COM
    description: How M@S renders prices and offers from commerce services.
  - name: code
    prefix: CODE
    description: How M@S code is written and reviewed.
  - name: test
    prefix: TEST
    description: How M@S is tested.
---

# Contents

* [Decisions](decisions/index.md) - Why we chose what we chose (ADRs). Append-only.
* [Guidelines](guidelines/index.md) - How we work, as MUST and SHOULD rules with stable identifiers.
* [Specs](specs/index.md) - Contracts that producers and consumers implement, versioned with semver.
