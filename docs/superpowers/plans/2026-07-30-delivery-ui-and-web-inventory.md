# Delivery controls and inventory — historical plan

> **Status: superseded.** This July 2026 proposal predates the current feature-based frontend, grouped API client, and deployment layout. Do not execute its old package-installation, viewer-port, iframe, or file-path instructions. The maintained guides in `docs/` describe current behavior.

## Security decision

The proposed standalone `mineflayer-web-inventory` viewer is not part of the supported product. Its unauthenticated interface could bypass the dashboard's session and owner-scoped access controls. Do not add a viewer port or iframe without a separate security review and authenticated design. Keep inventory access behind the existing authenticated bot API.

## Current references

- Delivery settings and order actions are documented in [API](../../API.md) and [Architecture](../../ARCHITECTURE.md).
- Current pages are organized under `frontend/src/features/`.
- API and WebSocket calls are maintained in `frontend/src/services/apiClient.js`.
- The current contribution and verification workflow is in [`CONTRIBUTING.md`](../../../CONTRIBUTING.md).

This archive is retained for the design decision above; it is not a task list.