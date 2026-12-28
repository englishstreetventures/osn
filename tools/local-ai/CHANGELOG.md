# @tools/local-ai

## 0.1.2

### Patch Changes

- Updated dependencies [6c73a1d]
  - @musubi/infra@0.12.20

## 0.1.1

### Patch Changes

- Updated dependencies [a8ad9e8]
  - @musubi/infra@0.12.19
  - @musubi/ai@0.1.1

## 0.1.0

### Minor Changes

- 9081f85: The Musubi AI Worker makes our products' AI model calls. It finds who pays for a call, holds the most the call can cost, asks Claude once and charges the real cost, within a cap for the day and limits on free use. It deploys to dev alone, with AI off, and no product calls it yet. osn-api checks its health at `GET /health/ai` and has it clear old ids in the six-hourly run.

### Patch Changes

- Updated dependencies [9081f85]
  - @musubi/ai@0.1.0
  - @musubi/infra@0.12.18
