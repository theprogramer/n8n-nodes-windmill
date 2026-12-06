# Changelog

## 0.1.2

- First release published from GitHub Actions with npm provenance (trusted publishing).

## 0.1.1

- CI: actions bumped to Node 24 compatible versions; CI can be run manually.
- First public release.

## 0.1.0

### Features

- **Windmill** node: run scripts and flows via webhook (wait with polling + timeout, or async), job get/result/cancel/list, scripts, flows, variables and resources. Arguments mapped from the script/flow schema. Usable as an AI tool.
- **Windmill Trigger**: workspace events webhook (auto-registered, token protected, previous webhook restored) and custom webhook with shared secret.
- **Windmill Job Trigger**: polls completed jobs with status/path filters.
- **Windmill API** credential (base URL, workspace, bearer token) with connection test.
