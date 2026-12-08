# Feature: Telegram RBAC, Phone Verification & Channel Setup
Branch: `feat/telegram-rbac-access` (baseline: `5522bd1`)
Risk: items 1, 2, 3, 4 (SQLite schema migration, security/access-control & anti-spoofing, shared execution contract, background Telegram polling worker concurrency)

## Specs
- **S1**: Easy channel configuration inside `Recibir mensaje` (`message`) node ("escoger como un lugar donde hacerlo" — `Simulador web` vs `Telegram`), entering the `@BotFather` token and saving it automatically with the workflow.
- **S2**: Workflows genuinely active on Telegram ("que los flujos esten realmente activos en telegram") — backend persistent background polling worker (`telegram_bots` with `active=1`, `deleteWebhook` before polling, survives tab close & workflow switches) + showcase multi-workflow poller persisted in `localStorage`.
- **S3**: Role management inside `Recibir mensaje` (`access_control` with editable roles, permissions `allow_knowledge`/`allow_write`/`allow_reports`, per-role `allowed_document_ids`, `allowed_collections`, `blocked_topics`, optional 2-step `require_pin`/`pin`, phone-based user directory, and `unknown_policy`: `deny` or `guest_role`).
- **S4**: Telegram phone-number verification using Telegram's native `request_contact: true` button, strict anti-spoofing check (`contact.user_id == from.id`), persistent verified session per `(workflow_id, chat_id)`, optional 2-step PIN challenge, pending message replay after verification, and `/salir` / `/cerrar` session reset.
- **S5**: Deterministic enforcement across both engines (`backend/app.py`, `frontend/src/demo.ts`, `api/chat.ts`): physically filter unauthorized documents/collections before context assembly, deterministically block `blocked_topics`, block `register`/`query`/`report`/`export`/`inventory`/`restock` when role lacks permission, and inject strict role boundaries into LLM prompts.
- **S6**: Simulator identity tester bar when `access_control.enabled` is true (pick registered user, unregistered number, or custom phone; handle `awaiting_verification` PIN inline) + live `TG` active badge on saved workflows in the sidebar.
- **S7**: Full backward compatibility: all 25 backend tests and 15 frontend tests continue to pass; flows without `access_control` behave identically to baseline.

## Tasks
| ID | Task | Specs | Route | Status | Commit |
| --- | --- | --- | --- | --- | --- |
| T1 | Shared frontend access module (`frontend/src/access.ts`), `model.ts`, `engine.ts` neutral copy & `access.test.ts` | S3, S5 | inline | done | `01d50fa` |
| T2 | Backend RBAC, phone verification, anti-spoofing & persistent Telegram worker (`backend/app.py`, `backend/test_app.py`) | S2, S3, S4, S5, S7 | inline | done | `d93e6a9`, `bffb976` |
| T3 | Vercel serverless (`api/chat.ts`) & showcase engine (`frontend/src/demo.ts`, `frontend/src/demo.test.ts`) RBAC enforcement | S3, S5 | inline | done | `01d50fa`, `bffb976` |
| T4 | `Recibir mensaje` UI, channel/Telegram setup, RBAC role manager, active `TG` badge & simulator tester (`frontend/src/main.tsx`, `frontend/src/style.css`) | S1, S2, S3, S4, S6 | inline | done | `088f09c`, `bffb976` |
| T5 | Full verification (backend + frontend tests, standard & showcase builds) & independent read-only verifier | S1-S7 | inline + verifier | done | `bffb976` |

## Log
- **L1**: "es que queremos una forma de evitar que las personas accedan al contenido que no deben, entonces quizas nos gustaria que haya como una gestion de roles en el de mensaje o algo asi, que verifique con el numero de telefono de telegram o algo asi, y que los flujos esten realmente activos en telegram y una forma facil de configurarlo desde el nodo de mensajes, donde puedas escoger como un lugar donde hacerlo, y puedas ingresar el token ahi y se guarde"
- **L2**: "no quiero que tengas que elegir entre uno u otro, ya que si quiero que por ejemplo, el simulador web sea para probarlo pero el telegram este activo para realmente usarlo"
