# Stateless Nodaly web prototype
Branch: codex/vercel-static-demo. No remote mutation.
Verification: Vitest, production build and browser smoke test.

## Specs
- S1. “solo quiero que en vercel se vea un prototipo del funcionamiento” — deploy the existing editor and presentation as static Vite assets with simulated workflows.
- S2. “sin nada de persistencia ni nada” — no backend, database, credentials, or browser storage; session data is discarded on reload.
- S3. “asi como esta en local para ver la idea y ya” — preserve the current editor and its three classroom templates; leave local server behavior unchanged.

## Tasks
- [x] T1 · S1–S3 · inline (one static demonstration mode with a single integration seam) · build, test, and verify the static demo (754b04e).
## Log
L1 — User request (verbatim):

> ah dice esto en vercel, ayudame con eso Configure this repository to deploy on Vercel as a project with multiple services.
>
> Here is a suggested `vercel.json` to add to the repo root directory, auto-detected from the repository layout. Treat it as a starting point, not a finished answer:
>
> ```json
> {
>   "$schema": "https://openapi.vercel.sh/vercel.json",
>   "services": {
>     "backend": {
>       "root": "backend",
>       "framework": "fastapi"
>     },
>     "frontend": {
>       "root": "frontend",
>       "framework": "vite"
>     }
>   },
>   "rewrites": [
>     {
>       "source": "/api/(.*)",
>       "destination": {
>         "service": "backend"
>       }
>     },
>     {
>       "source": "/(.*)",
>       "destination": {
>         "service": "frontend"
>       }
>     }
>   ]
> }
> ```
>
> ## How Vercel services work
>
> Services let one repository deploy multiple backends and frontends as a single Vercel project, with shared routing, environment variables, and one domain. Each service is built independently, and at request time Vercel routes to a service based on the top-level rewrites.
>
> - Define each service under the top-level `services` key. A service's `root` is its directory relative to the directory containing `vercel.json`; `framework`, `runtime`, `entrypoint`, and `buildCommand` are set per service.
> - A service is **internal by default** and receives no public traffic. It is only reachable from the internet if a top-level rewrite targets it, using the object form: `{ "source": "/api/(.*)", "destination": { "service": "my_backend" } }`.
> - Order rewrites from the most specific path to the least; a catch-all `/(.*)` should come last.
> - In services mode, build and runtime keys (`functions`, `installCommand`, `buildCommand`, `devCommand`, `ignoreCommand`, `outputDirectory`, `framework`) are not valid at the top level and must move into the service they belong to. Public routing keys stay at the top level.
> - `vercel dev` runs all services together locally and injects binding variables. Use this command for testing.
>
> Docs: https://vercel.com/docs/services
>
> ## What I need you to do
>
> 1. **Add bindings for internal services.** Any service that calls another service should use a binding, declared on the *calling* service. A binding injects the target's internal URL into the calling service — it does not make the target public. Each entry looks like:
>
>    ```json
>    "bindings": [
>      { "type": "service", "service": "inventory", "format": "url", "env": "INVENTORY_URL" }
>    ]
>    ```
>
>    All four fields are required: `type` is always `"service"`, `service` is the target's name in `services`, `format` is always `"url"`, and `env` is the variable Vercel injects the target's base URL into. Do not set that variable yourself.
>
> 2. **Update the application code to match the routing and bindings.** Read the code to find where services currently call each other — hardcoded hostnames, localhost ports, internal base URLs, service-discovery config, docker-compose hostnames — and change them to read the bound variable, e.g. `await fetch(new URL('items/123', process.env.INVENTORY_URL))`. Also reconcile the code with the public paths: if a service is mounted under a path prefix, make sure its routes and any client-side URLs agree with it. Bindings resolve at runtime in functions only — not during builds, and not in middleware.
>
> 3. **Confirm the details with me before you finish.** The service names, the public rewrites, and the bindings in the snippet above are inferred and may be wrong. Show me the final `vercel.json` and explicitly ask me to confirm:
>    - the **name** of each service,
>    - which services should be **public** and on what path, and which should stay internal,
>    - the **bindings** you added, i.e. which service calls which.
>
>    Ask about anything you had to guess rather than assuming it.

L2 — User: “pues podemos tener lo completo_” then “si” to the explicit private, persistent deployment proposal.
L3 — Routing and server-side binding behavior verified against Vercel Services docs. Local Docker images include PostgreSQL; only isolated local test data will be used.


L2 — User correction (verbatim):

> espera, mantengamoslo simple, solo quiero que en vercel se vea un prototipo del funcionamiento, sin nada de persistencia ni nada, asi como esta en local para ver la idea y ya

The prior draft was stashed; a new local branch was created from the same baseline.

L4 — Vercel showcase implemented in 754b04e. Vitest RED observed before implementation; 8/8 GREEN. Local production build and Chrome smoke passed. Independent verifier passed S1/S3 and initially reproduced direct-deck storage. Added Vercel-only CSP sandbox; independent Chrome recheck passed S2. No deployment or push. Engram mirror pending: host registration unavailable.
