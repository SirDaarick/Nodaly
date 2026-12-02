# REVIEW — Nodaly 9:16 Launch Trailer

## 1. Creative Calls & Unbuilt Storylines
- **Built storyline:** Hybrid A + C (*"From Scattered Files & Requests to One Connected Node Flow"*), expanding Storyline A's visceral operational pain-to-relief chain across three distinct real Nodaly workflows:
  1. **Documents (`Flujo 1`):** `Base de conocimiento` (`Catalogo.pdf + Stock.xlsx`) → `Agente de IA` → `Exportar archivo` (`Cotizacion_Lista.pdf`).
  2. **Records (`Flujo 2`):** `Recibir mensaje` → `Registrar información` → `Consultar registros` (`Insumos · Hoy · $850.00`).
  3. **Reports (`Flujo 3`):** `Generar informe` → `Exportar archivo` (`Reporte_Operativo.xlsx`) → `Responder`.
- **Unbuilt alternatives (`STORYLINES.md`):**
  - Pure Storyline A (single incoming WhatsApp quote message only).
  - Storyline B (vertical split-screen comparing manual operations vs. node flow).
  - Pure Storyline C (single static frame mutating labels without opening/closing worlds).

## 2. Measured vs. Visually Inspected
- **Measured (`hyperframes check --json --safe-zone tiktok`):**
  - `lint`: 0 errors, 0 warnings (`filesScanned: 7`).
  - `runtime`: 0 errors, 0 warnings.
  - `layout` (TikTok 9:16 safe zone): 0 errors, 0 warnings, 0 info (`totalIssueCount: 0`).
  - `contrast` (WCAG AA): 59/59 text checks passed (`0` failures).
  - `craft`: 208 samples at `0.125s` step — 0 errors (`first_frame_empty`, `line_unread`, `text_below_floor`, and `dead_stretch` all clear).
- **Visually inspected (`snapshot --review` + targeted seam/beat snapshots):**
  - Inspected `review-beats.jpg`, `review-phone.jpg` (`360px` mobile width), all 5 seam strips (`review-seam-01.jpg`..`05.jpg`), and post-fix verification sheet (`contact-sheet.jpg`).
  - Fixed during review:
    - `t=8.0–12.4s · s3.html · repeated fromTo baseline overlap` → switched second tween on `#s3-t2` and `#s3-deck-b` to `tl.to(...)` with `0.04s` clean clearance.
    - `t=7.8s, 14.8s, 22.6s · seams 2, 3, 5 · 1-frame empty canvas on cut` → ensured outgoing portals reach solid `opacity: 1` in `0.10s` and incoming hero containers start visible at `t=0.0`.
    - `t=19.9s · s5.html · descender clip on "Cero código."` → increased `.s5-line-mask` bottom padding to `16px` and `line-height` to `1.12`.
    - `t=24.3s · s6.html · duplicate "N" monogram (icon above full lockup)` → replaced upper duplicate icon with a connected 3-node schematic (`▤ ── ✦ ── ⇩`) above the single `432px` `assets/nodaly.webp` hero lockup.
- **Unchecked by ear:** Audio is intentionally absent (silent render); sound was neither synthesized nor heard.

## 3. Weakest Shot & Future Upgrade
- **Weakest shot:** `S3` (`7.8–14.8s`) swaps all three node decks inside the same vertical Studio frame; with live screen-captured footage or custom Lottie micro-illustrations per file preview, each workflow swap could show even richer document previews inside the nodes.

## 4. Warnings Kept on Purpose
- **`film_silent` (craft warning):** Kept intentionally per `sound.md §3` because no HeyGen music catalog session or local BGM/TTS model is active, and TikTok/Instagram Reels creators typically attach trending native platform audio or drop a custom `.mp3`/`.wav` into `assets/`.
