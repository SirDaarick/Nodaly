// Run with the bundled Playwright package on NODE_PATH; no app dependencies change.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const deck = path.resolve(__dirname, '../output/presentaciones/nodaly-fepi.html');
const webDeck = path.resolve(__dirname, '../frontend/public/presentaciones/nodaly-fepi.html');
const expected = [
  'Descripción de la idea', 'Planteamiento del problema', 'Justificación', 'Objetivos',
  'Problemática', 'Propuesta de valor', 'Segmento de mercado',
  'Antecedentes: Contexto histórico', 'Antecedentes: Situación actual', 'Antecedentes: Competencia de mercado',
  'Técnicas de análisis: FODA', 'Técnicas de análisis: Entrevista', 'Técnicas de análisis: Requisitos',
  'Metodología Design Thinking', 'Técnica 1: Descubrir', 'Técnica 2: Entrevista',
  'Preguntas: contexto y problemas', 'Preguntas: necesidades y prioridad',
  'Hallazgos de las entrevistas', 'Mapa de empatía', 'Técnica 3: Brainstorming',
  'Síntesis del brainstorming', 'Cierre',
];

(async () => {
  assert(fs.existsSync(deck), 'The complete HTML presentation has not been created');
  assert(fs.readFileSync(deck).equals(fs.readFileSync(webDeck)), 'The standalone and web presentations must match byte for byte');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'nodaly-deck-check-'));
  console.log('Scratch:', scratch);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const context = await browser.newContext({ offline: true, reducedMotion: 'reduce', acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const embedded = await context.newPage({ viewport: { width: 1280, height: 720 } });
    embedded.on('pageerror', error => errors.push(error.message));
    await embedded.setContent('<iframe sandbox="allow-scripts" width="1200" height="640"></iframe>');
    await embedded.locator('iframe').evaluate((iframe, html) => { iframe.srcdoc = html; }, fs.readFileSync(webDeck, 'utf8'));
    const frame = embedded.frameLocator('iframe');
    await frame.locator('.editor-tools').waitFor({ state: 'hidden' });
    const next = frame.locator('#next');
    await next.press('e');
    assert.equal(await frame.locator('body.editing').count(), 0);
    await next.press('ArrowRight');
    assert.equal(await frame.locator('.slide.active').getAttribute('id'), 'slide-2');
    await embedded.close();
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(pathToFileURL(deck).href);
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(await page.locator('.slide-heading h2').allTextContents(), expected);
    assert.equal(await page.locator('.slide .source').count(), 0);
    assert.equal(await page.getByText(/Fuente: documento del proyecto/).count(), 0);
    assert.equal(await page.locator('.questions tbody tr').count(), 12);
    assert.equal(await page.locator('#slide-20 tbody tr').count(), 4);
    assert.equal(await page.locator('#slide-6 table').count(), 0);
    assert.equal(await page.locator('#slide-6 .flow-node').count(), 3);
    assert.equal(await page.locator('#slide-7 .slide-body > p:only-child').count(), 1);
    assert.equal(await page.locator('#slide-7 .slide-body > p *').count(), 0);
    assert.match(await page.locator('#slide-7 .slide-body').textContent(), /Nodaly ayuda a .* a .* mediante .*, permitiéndoles /s);
    const alternatives = page.locator('#slide-11 .panel');
    assert.deepEqual(await alternatives.locator('h3').allTextContents(), ['Zapier', 'Make', 'CrewAI', 'LangChain', 'Langflow', 'Flowise']);
    assert(await alternatives.locator('p').evaluateAll(paragraphs => paragraphs.every(p => /Qué es: .+Nodaly: .+/.test(p.textContent))));
    assert.match(await page.locator('#slide-8 .slide-body').textContent(), /Ciudad de México/);
    assert.match(await page.locator('#slide-4 .slide-body').textContent(), /personal especializado/);
    assert.doesNotMatch(await page.locator('#slide-17 .slide-body').textContent(), /eventos|construcción|gimnasio|educación digital/i);
    assert.equal(await page.locator('#slide-1 header').innerText(), 'Equipo 4 / Grupo 7BM1');
    assert.equal(await page.locator('#slide-1 .people').getByText('Flores Gonzalez Gael', { exact: true }).count(), 1);
    assert.equal(await page.locator('#slide-1 .people').getByText(/Marisol/i).count(), 0);
    assert(await page.locator('.cover-marks img').evaluateAll(imgs => imgs.every(img => img.offsetHeight > 82)));
    for (const n of [12, 13, 14]) {
      const body = page.locator(`#slide-${n} .slide-body`);
      assert.equal(await body.locator(':scope > img').count(), 1);
      assert.equal(await body.textContent(), '');
    }
    for (const [slide, figures] of [[1, ['1', '1']], [12, ['7']], [13, ['8']], [14, ['9']], [15, ['12']], [16, ['13']], [17, ['14']], [21, ['24']], [22, ['25']]]) {
      assert.deepEqual(await page.locator(`#slide-${slide} img`).evaluateAll(imgs => imgs.map(img => img.dataset.pdfPage)), figures, `Original PDF figures on slide ${slide}`);
    }
    assert.equal(await page.getByText(/flujo ilustrativo|preparar borrador|ejemplo de automatización/i).count(), 0);
    assert.equal(await page.locator('h1').innerText(), 'Nodaly');
    assert(await page.evaluate(() => [...document.fonts].some(f => f.status === 'loaded')));
    const count = await page.locator('.slide').count();
    assert.equal(count, 24);
    await page.evaluate(() => localStorage.setItem('nodaly-fepi-c-v5:' + location.pathname, JSON.stringify({ 'text-1': 'Previous version' })));
    await page.reload();
    assert.equal(await page.locator('h1').innerText(), 'Nodaly', 'Previous deck edits must not overwrite revised content');
    for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(viewport);
      await page.keyboard.press('Home');
      for (let i = 0; i < count; i++) {
        assert.equal(await page.locator('.slide.active').count(), 1);
        const layout = await page.locator('.slide.active').evaluate(slide => {
          const box = slide.getBoundingClientRect();
          const outside = [...slide.querySelectorAll('h1,h2,h3,p,li,td,th,.panel,.flow-node,.source')].filter(el => {
            if (el.closest('aside')) return false;
            const r = el.getBoundingClientRect();
            return r.width && (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1 || el.scrollWidth > el.clientWidth + 2);
          }).map(el => `${el.tagName}: ${el.textContent.slice(0, 65)}`);
          const content = slide.querySelector('.slide-body');
          const children = content ? [...content.children].map(el => el.getBoundingClientRect()) : [];
          const midpoint = children.length ? (Math.min(...children.map(r => r.top)) + Math.max(...children.map(r => r.bottom))) / 2 : null;
          return { ratio: box.width / box.height, outside, fitsViewport: box.left >= -1 && box.top >= -1 && box.right <= innerWidth + 1 && box.bottom <= innerHeight + 1, contentOverflow: content ? content.scrollHeight > content.clientHeight + 2 : false, centered: midpoint === null || Math.abs(midpoint - content.getBoundingClientRect().top - content.getBoundingClientRect().height / 2) < box.height * 0.08 };
        });
        assert(Math.abs(layout.ratio - 16 / 9) < 0.001);
        assert.equal(layout.fitsViewport, true, `Stage must fit the viewport immediately on slide ${i + 1}`);
        assert.equal(await page.locator('.slide:not(.active)').evaluateAll(slides => slides.every(slide => getComputedStyle(slide).visibility === 'hidden' && getComputedStyle(slide).opacity === '0')), true, 'Inactive slides must not show through');
        assert.deepEqual(layout.outside, [], `Slide ${i + 1} at ${viewport.width}`);
        assert.equal(layout.contentOverflow, false, `Content overflow on slide ${i + 1}`);
        assert.equal(layout.centered, true, `Unbalanced vertical layout on slide ${i + 1}`);
        assert.equal(await page.locator('.slide.active img').evaluateAll(imgs => imgs.every(img => img.complete && img.naturalWidth > 0)), true);
        if (viewport.width === 1280) await page.screenshot({ path: path.join(scratch, `slide-${String(i + 1).padStart(2, '0')}.png`), animations: 'disabled' });
        if (viewport.width === 390 && i === 0) await page.screenshot({ path: path.join(scratch, 'mobile.png') });
        if (i < count - 1) await page.keyboard.press('ArrowRight');
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.keyboard.press('Home');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await page.locator('.slide.active').getAttribute('id'), 'slide-1');
    await page.locator('#next').click();
    assert.equal(await page.locator('.slide.active').getAttribute('id'), 'slide-2');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('PageUp');
    assert.equal(await page.locator('.slide.active').getAttribute('id'), 'slide-2');
    await page.keyboard.press('Home');
    await page.mouse.wheel(0, 150);
    await page.waitForFunction(() => document.querySelector('.slide.active').id === 'slide-2');
    await page.keyboard.press('Home');
    await page.evaluate(() => {
      const viewport = document.querySelector('.deck-viewport');
      viewport.dispatchEvent(new TouchEvent('touchstart', { touches: [new Touch({ identifier: 1, target: viewport, clientX: 800, clientY: 350 })] }));
      viewport.dispatchEvent(new TouchEvent('touchend', { changedTouches: [new Touch({ identifier: 1, target: viewport, clientX: 300, clientY: 350 })] }));
    });
    assert.equal(await page.locator('.slide.active').getAttribute('id'), 'slide-2');
    await page.locator('#open-index').click();
    await page.locator('#index-dialog button[data-go]').last().click();
    assert.equal(await page.locator('.slide.active').getAttribute('id'), `slide-${count}`);
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.slide.active').getAttribute('id'), `slide-${count}`);
    assert.match(await page.locator('.slide.active').innerText(), /Evaluar/);
    await page.keyboard.press('Home');
    await page.keyboard.press('e');
    const title = page.locator('h1');
    await title.fill('Nodaly prueba');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('.slide.active').getAttribute('id'), 'slide-1', 'Editing must not change slides');
    await title.press('Tab');
    await page.locator('#edit-toggle').click();
    await page.reload();
    assert.equal(await page.locator('h1').innerText(), 'Nodaly prueba');
    await page.keyboard.press('e');
    await title.fill('Nodaly');
    await title.press('Tab');
    const downloadEvent = page.waitForEvent('download');
    await page.locator('#save-file').click();
    const download = await downloadEvent;
    const exported = path.join(scratch, 'export.html');
    await download.saveAs(exported);
    assert.match(fs.readFileSync(exported, 'utf8'), /<h1[^>]*>Nodaly<\/h1>/);
    const exportedPage = await context.newPage();
    await exportedPage.goto(pathToFileURL(exported).href);
    assert.equal(await exportedPage.locator('[contenteditable="true"]').count(), 0);
    assert.equal(await exportedPage.locator('.slide.active').getAttribute('id'), 'slide-1');
    await exportedPage.close();
    await page.locator('#edit-toggle').click();
    await page.emulateMedia({ media: 'print' });
    assert.equal(await page.locator('.slide').evaluateAll(slides => slides.every(slide => getComputedStyle(slide).visibility === 'visible')), true);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({ result: 'PASS', slides: count, viewports: 2, navigation: true, index: true, editing: true, export: true, offline: true, print: true, errors }));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
