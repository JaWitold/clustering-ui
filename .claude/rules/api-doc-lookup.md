# API Endpoint & Schema Lookup (`doc.json`)

When a request requires adding, changing, planning, or debugging backend API integrations and the exact endpoints, HTTP methods, parameters, or request/response schemas are **not explicitly specified in the request**:

1. **Check the live OpenAPI spec first:**
   - Probe `http://localhost:2080/v2.0/api/doc.json` (or `<VITE_API_BASE_URL>/api/doc.json` if overridden) with a short timeout, e.g.:
     ```bash
     curl -sf --max-time 3 http://localhost:2080/v2.0/api/doc.json
     ```
2. **When `doc.json` is available:**
   - Query/filter the relevant `paths` and `components.schemas` (e.g., via `jq` or a short `python3`/`node` one-liner) rather than loading the entire JSON document into context.
   - Use the verified paths, methods, query/path parameters, and field types to update `src/api/` (`client.ts`, `movement.ts`, `strategyPrograms.ts`), `src/types/clustering.ts`, and `fixtures/mockApi.ts`.
3. **When `doc.json` is unavailable (offline, connection refused, or timeout):**
   - Do **not** guess or invent undocumented endpoint paths or response fields.
   - Check what is already defined in `src/api/`, `src/types/`, and `fixtures/mockApi.ts`.
   - If a needed endpoint or schema is missing or cannot be verified, explicitly report that `http://localhost:2080/v2.0/api/doc.json` was unreachable and ask the user for the contract (or confirm before stubbing in `fixtures/mockApi.ts`).
