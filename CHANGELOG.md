# Changelog

## 2.1.0

- Removed the unused Elastic APM hook. The admin no longer imports `local/tracking.js`, so implementations may delete theirs.
- The admin no longer reads the `TRACING_SERVER` environment variable, and `tracingServer` is gone from `environmentConfig` and `/config`. It can be removed from deployment config.
- Every request to the API (GraphQL, REST, and uploads) now sends a W3C `traceparent` header, so the API's OpenTelemetry spans join a trace the admin chose. Every user event passed to `uiInteractionsLogger` now carries `additionalProperties.traceId`, the trace holding the API requests sent since the previous event (or since the last idle second, whichever is later). Search for that trace id in your tracing backend to see the server work behind an event.
