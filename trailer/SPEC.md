# SPEC — Nodaly 9:16 Social Launch Trailer

```text
GOAL:    Make any business owner scrolling TikTok or Instagram Reels recognize their daily chaos of scattered PDFs, Excel sheets, and requests—and see how effortlessly Nodaly automates all of them just by connecting visual nodes.
OUTPUT:  HyperFrames, 1080 x 1920, 30 fps (vertical 9:16)
TIME:    26.0 s x 30 fps = 780 frames
SAFE:    All readable text and hero UI strictly inside x: 132..768 px, y: 300..1224 px (636 x 924 px safe stage), clearing TikTok/Reels top chrome, bottom caption zone (>1248 px), and lower-right action rail (>780 px below y=840 px).
LOOK:    Grounds:
         - S1 Desk Tension: #eae7f3 flat lavender-slate with 1px #d7d2e6 subtle grid lines
         - S2/S3/S6 Studio Home: #f9f8fc with 24px dot matrix (#c7c2d8, 1.5px dots)
         - S4 Payoff Stage: #f1eef9 iris-tinted Studio surface
         - S5 Authority Claim: #190e48 Studio Indigo (--ink)
         Ink & Accents:
         - Primary ink: #190e48 (--ink)
         - Secondary copy: #565069 (darkened from #625e73 for >6.0:1 WCAG AA contrast at mobile sizes)
         - Brand accent (rationed): #584292 (--iris) on selected node ring, ports, and 1 accent word/pill per beat
         - Edge wire: #8978ac (3px cubic Bezier), active pulse #584292, completed #1f9d86
         - Semantic node icon badges:
           blue (#e6f2fe bg / #2b7ac9 fg), teal (#e1f8f5 bg / #158f85 fg),
           purple (#eeeafd bg / #634fd9 fg), amber (#fff2dd bg / #c47d16 fg),
           rose (#fff0ee bg / #d45b5a fg), emerald (#e6f9f0 bg / #0d8a5f fg)
         Typography (bundled deterministic fonts, minimum >= 28px everywhere):
         - Display headlines: Outfit 800, 56-66px, line-height 1.06, letter-spacing -0.03em
         - Node titles & buttons: Outfit 700, 31-34px, letter-spacing -0.015em
         - Node descriptions & chips: Outfit 600, 28px; JetBrains Mono 700, 28px for file tags
         Medium & Depth:
         - Editorial tactile Studio UI: #ffffff cards, 2px solid #c9c4d7, radius 18px, shadow 0 10px 24px rgba(25,14,72,0.08), 0% neon/glow, 0% blur-glass.
OBJECTS: 1. Recognizable business files: PDF sheet ("Catalogo.pdf", red #c94a4a header tag), Excel sheet ("Gastos_Ventas.xlsx", green #0d8a5f header + cell rows), Client request card ("Pedido urgente").
         2. Nodaly Studio Window Header: #190e48 top bar with "Estudio de flujos" label and white "▶ Probar" button.
         3. Scaled 1.8x Nodaly Nodes (.node-card): 56x56px rounded-14px category icon square (✉, ▤, ✦, ▣, ⌕, ▥, ⇩, ↗), bold title, 28px subtitle/file chip, circular 16px #584292 input/output handles with 3px #ffffff border, right status badge.
         4. Pointer cursor (46x46px high-contrast #190e48 arrow with 3px white outline) that drags cables and clicks "Probar".
         5. Official brand files: assets/nodaly-icon.png and assets/nodaly.webp (transparent/white lockup card).
MOTION:  - Enter: expo.out / power4.out (11-14 frames / 0.36-0.46s)
         - Port & node snap: back.out(1.35) (10 frames / 0.33s) on scale/y only
         - Camera / morph / colour flood: power2.inOut (12 frames / 0.40s)
         - Exit / zoom-through: power3.in (9 frames / 0.30s)
         - Titles: 5 distinct entrances across scenes; 100% dead still once landed.
SHOTS:   - S1 [0..126f | 0.0-4.2s] HOOK & TENSION ("s1"): Frame 0 opens live with "¿Tu negocio vive entre archivos sueltos?" + Catalogo.pdf & Ventas.xlsx on #eae7f3 desk. At 1.5s extra files & manual error stamp pile on; title swaps at 2.0s to "Todo disperso. Todo a mano" (held 1.8s). At 3.8s cursor clicks Catalogo.pdf -> card expands to fill frame into S2.
         - S2 [126..234f | 4.2-7.8s] REVEAL ("s2"): #f9f8fc Studio dot-grid canvas + #190e48 header. Headline blurs in word-by-word: "Conecta tus procesos con nodos" (held 2.8s). Catalogo.pdf + Ventas.xlsx dock inside "Base de conocimiento" (▤); cursor drags #8978ac Bezier wire from top handle into "Agente de IA" (✦) with tactile snap. Camera pans down wire at 7.4s.
         - S3 [234..444f | 7.8-14.8s] MULTI-FLOW PROOF ("s3"): One vertical 3-node Studio stage rewires cleanly across 3 real business flows (~2.3s each):
             * Beat A (7.8-10.1s): "Cruza PDFs y hojas Excel" -> Base de conocimiento (▤) -> Agente de IA (✦) -> Exportar archivo (⇩ Cotizacion.pdf).
             * Beat B (10.1-12.4s): "Registra ventas, gastos o stock" -> Recibir mensaje (✉) -> Registrar información (▣ Tabla Gastos) -> Consultar registros (⌕ $850.00).
             * Beat C (12.4-14.8s): "Crea informes y responde al instante" -> Generar informe (▥ Corte semanal) -> Exportar archivo (⇩ Reporte.xlsx) -> Responder (↗).
             At 14.45s cursor clicks "▶ Probar" in #190e48 header and zooms through button.
         - S4 [444..588f | 14.8-19.6s] PAYOFF ("s4"): #f1eef9 stage. Headline "Un clic y todo corre solo" lands still. 3-node pipeline pulses top-to-bottom turning badges green "✓ Completado" in 0.22s cascade, delivering two crisp output cards: "Reporte_Final.xlsx" + "Resumen_Cliente.pdf" with "✓ Datos cruzados y enviados". At 19.25s #190e48 indigo floods from bottom up.
         - S5 [588..678f | 19.6-22.6s] CLAIM ("s5"): #190e48 Studio Indigo ground. Stacked kinetic lines mask-in crisp and hold dead still: "Cualquier negocio." / "Cero código." / accent pill "Solo une tus nodos" flanked by two connected node ports + 28px industry tags ("Ventas · Archivos · Reportes").
         - S6 [678..780f | 22.6-26.0s] END CARD ("s6"): #f9f8fc Studio dot-grid ground. Two #584292 node handles connect at center, stamping assets/nodaly-icon.png and wiping in assets/nodaly.webp inside a crisp brand plate, tagline "Optimiza tus procesos nodo por nodo", and #190e48 CTA button "Empieza con Nodaly →" held steady 23.4-26.0s (2.6s hold).
BANNED:  Dark void with tiny floating UI; neon/glow/bloom/particles; purple-blue mesh gradients or glassmorphism; cream paper + serif + 01/02 mono labels; drifting/scaling landed titles; 3-card horizontal feature rows; docked corner logo; any readable text < 28px; any text or hero card outside x:132..768, y:300..1224.
QA:      t=0.0s (non-empty thumbnail hook), t=2.5s (S1 tension stack + swapped title), t=5.8s (S2 connected Bezier wire), t=8.9s / 11.2s / 13.5s (all 3 flows in S3), t=17.4s (S4 green cascade + exported files), t=21.0s (S5 claim on #190e48), t=24.5s (S6 end card lockup + CTA). Zero check errors, zero safe-zone violations.
```
