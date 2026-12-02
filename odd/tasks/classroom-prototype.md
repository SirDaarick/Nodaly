# Nodaly classroom prototype
Objective: Implement the agreed seven-node local prototype; preserve original HTML and PDF.
Delivery: local application, no publishing; repository has no Git metadata, so commits are unavailable unless initialized. Checks: backend unittest, frontend build and browser smoke.

## Specs
S1. User: "genial, ahora por favor implementalo con agentes de terra 6.1, tu revisa el resultado". Use Terra 6.1 agents and parent review.
S2. User: "tiene que ser un prototipo sencillo" and "mostrarlo en clase durante 10 min". Local classroom prototype, not production platform.
S3. Accepted nodes: Receive message, Knowledge base, AI Agent, Reply, Register information, Query records, Generate report. Nodes are configurable composed actions, not arithmetic primitives or customer-specific workflows.
S4. User: "donde puedan poner archivos y ahi puedan contestar los mensajes el bot con base en esa info". Pasted text + PDF/TXT; grounded answers and explicit missing-information fallback; sources shown.
S5. Three functional templates: document assistant; expense extraction/preview/confirmed registration; date/category filtered expense report. Records and workflows persist after restart. Reports use exact deterministic money calculations.
S6. Editable node canvas: add/move/connect/delete/configure, persist graph, validate compatible connections and reject cycles/incomplete/disconnected action graphs; follow edges rather than array order. Knowledge node supplies agent context. States and per-node results visible; failure halts subsequent actions.
S7. Preserve existing clay/purple/teal visual identity; responsive editor, settings and chat/results. No real messaging integrations, login, OCR, arbitrary tools/code/SQL, external deployment, automatic credential use or sensitive demo data.
S8. Explicit labeled offline demo mode works without API key. Optional real AI configured by user in backend only; no external AI requests in automated tests. Validate uploads and input, bound text, no duplicate confirmation inserts. Honest errors and no fake success/time/cost.

S9. User: "por favor ponlo completamente en español". Translate all application UI, templates, responses, errors, accessibility and demo guides to neutral professional Spanish; preserve internal identifiers and existing user-authored data.

## Tasks
T1 | S2-S8 | delegated backend | complete | Backend, persistence, uploads, execution and tests; independent backend surface.
T2 | S2-S8 | delegated frontend | complete | React editor and demo UX; independent frontend surface, shared contract below.
T3 | S1-S8 | inline parent | complete | Integration, independent review, browser proof, launch docs.

T4 | S9 | delegated frontend/backend | complete | Terra 6.1 agents translated disjoint surfaces; parent integrated and checked.

## API contract
Server http://127.0.0.1:8000; Vite proxies /api. All JSON keys English; UI copy Spanish per S9; internal identifiers remain English.
Node types: message, knowledge, agent, reply, register, query, report. Node {id,type,position:{x,y},data:{label,config}}. Edge {id,source,target,sourceHandle?:string,targetHandle?:string}. Knowledge->agent is context (infer from source type); all other edges execution.
GET /api/health -> {status:'ok',mode:'demo'|'live'}.
GET /api/templates -> [{id,name,description,nodes,edges,message}]. IDs assistant, capture, report.
GET /api/workflows -> [{id,name,nodes,edges}]. PUT /api/workflows/{id} body {name,nodes,edges} -> same + id.
POST /api/documents multipart file -> {id,name,text_length}. GET /api/documents -> array same. DELETE /api/documents/{id} -> {deleted:true}.
GET /api/records -> [{id,date,concept,category,amount}] amount decimal string.
POST /api/run body {nodes,edges,message,run_id,confirm:false|true} -> {run_id,status:'completed'|'awaiting_confirmation'|'error',mode:'demo'|'live',steps:[{node_id,status:'completed'|'error'|'awaiting_confirmation',output:any}],reply:string,preview?:{date,concept,category,amount},sources?:[{name,page?:number}],report?:{total:string,count:number,groups:[{category,total:string,count:number}]},error?:string}.
Invalid graphs can use HTTP 422 with {detail:string}; UI handles it. Confirmation reuses same run_id, graph and message, server-owned validated preview; replays do not duplicate records.
Config keys: message {}. knowledge {text:string,document_ids:string[]}. agent {mode:'answer'|'extract'|'query',instructions:string}. register {collection:'expenses',field_map?:object}. query {collection:'expenses',period:'all'|'today'|'week'|'month',category:string}. report {amount_field:'amount',group_by:'category'|'none',title:string}. reply {template:string}; template empty uses previous output, variables simple known fields only.
Agent query output supplies date/category filters; query configured period/category used as defaults, explicit configured non-all period/category overrides extracted values. Agent extract fields date,concept,category,amount. Dates ISO YYYY-MM-DD; local calendar date, deterministic tests inject date.
Document assistant demo should extractively answer matching sentences with source names, abstain for missing answer; visibly label local demo as not a language model. Live provider optional, never required for demo. Max 3 documents per knowledge node, max 5MB each upload, max 24000 combined chars per knowledge context; reject oversized input, do not silently truncate.
Frontend node settings editable per config above; collection fixed expenses for now, backend engine node handlers business-neutral where sensible. Seed fictional sample expenses once in fresh DB.

## Log
L1. Original request: "genial, ahora por favor implementalo con agentes de terra 6.1, tu revisa el resultado".
L2. Parent inspected original HTML simulation; no Git root. Named delegation reason: independent frontend and backend units with disjoint edit surfaces and explicit shared API contract. Risk items 2/5: file trust boundaries and dependencies; parent review plus independent verifier after checks. No registry available yet; use exact installed skill paths. Engram mirror pending: hook cannot resolve session.
L3. T1/T2 implementation completed by gpt-6.1-terra agents. Parent reran checks and reviewed integration. Independent Terra verifier reproduced two blockers (partial expense write on failed downstream step; unsupported attribute answered from keyword overlap). One backend correction fixed both, scoped verifier recheck passed. Frontend canvas measurement bug required a second correction limited to the same rendering blocker; browser now confirms visible nodes.
L4. Parent added natural-question regression (your/much stopwords), valid-PDF sourced-answer test, removed React Flow attribution hiding, fixed root launch entry point, and supplied fictional demo material. Final backend 16 tests pass; frontend 5 tests pass; production build passes. Backend TestClient emits upstream httpx deprecation warning; malformed-PDF rejection tests emit parser diagnostics, not failures.
L5. Browser observed: TXT upload and source-grounded hours answer, missing-info fallback, expense preview/confirmation, 4 records and exact total 401.50, delete/reconnect/run, workflow save/reload and persisted source answer. Screenshots inspected at desktop/laptop/mobile widths. Initial smoke script failures included CLI quoting/strict locator errors and a startup-state assertion race; corrected selectors and explicit waits confirmed actual behavior.
L6. Local servers remain on 127.0.0.1:8000 and 127.0.0.1:5173. Optional external provider not called. Original PDF/HTML unchanged. Native review mode on; initial assessment reports untracked inventory requires explicit selection. Git metadata appeared during native tooling preflight (previously absent), no commits or remote changes made. Native review not yet completed; no receipt claimed.
L7. Final parent suite: 16 backend tests, 5 frontend tests and production build passed. Valid text PDF upload/source attribution covered. Offline browser demo verified uploaded file answers and unsupported-question fallback; exact report total 401.50 across 4 fictional records. Saved workflow and uploaded content survived backend/browser restart. Duplicate QA uploads removed; one fictional gym source remains. Cleanup command was denied by environment policy; isolated temporary test directories remain, no deletion retried. Source uncommitted; no push or publishing. Functional review complete; native review consent pending, no native approval claimed.

L8. User selected "2" (skip this candidate review). Exact provider-issued decline returned action=declined, consent=declined_this_candidate, matching target sha256:4016764ad6ed9ee42e61b27fc89256211ffc231460d2d7422a78f50976d29654. Future reviews remain enabled; no native approval claimed. Final health check: frontend HTTP 200 and backend status=ok, mode=demo. Implementation and functional review complete.

L9. User requested "por favor ponlo completamente en español". Terra agents localized interface/backend messages with tests; parent translated root README, frontend README and sample guide/content, renamed sample to informacion-gimnasio.txt, added localized period/id display and changed category filter to a Spanish-label select that preserves API keys. Parent preserved full validation-error fields while translating messages. No existing user data rewritten. Risk: none for requested localization; the translation does not introduce an unrequested API field/enum/schema break.
L10. Verification: backend 19 tests passed; frontend 6 tests and build passed. Browser checked Spanish default assistant, Spanish uploaded document answer, missing-information fallback, expense confirmation and Spanish filtered report. Native assessment medium, review_due=false, reason=under_budget; no new review started. Live provider not called. Existing framework deprecation warning and malformed-PDF test diagnostics remain non-failing. Engram persistence unavailable; local task log is authoritative.
