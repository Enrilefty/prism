import { before, after, test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserPath } from '../browser.mjs'
import { analyze } from '../analysis.mjs'

const label = 'பணம் செலுத்தத் தொடரவும்'
let browser
before(async () => {
  browser = await chromium.launch({ executablePath: browserPath() })
})
after(async () => browser?.close())

async function scan(t, html, settings = {}) {
  const page = await browser.newPage({ offline: true })
  t.after(() => page.close())
  await page.setContent(`<!doctype html><html lang="ta"><title>Ink</title>
    <style>.label{display:block;width:232px;font:32px/.7 sans-serif;
      padding:0;border:0;overflow:hidden;overflow-wrap:anywhere}</style>
    <body>${html}</body></html>`)
  const result = await analyze(page, { layout: true, accessibility: false, ...settings })
  const ink = result.issues.filter((i) => i.rule === 'glyph-clip')
  return { page, ink, result }
}

test('Tamil checkout fits horizontally but ink can cross the first or last line', async (t) => {
  const { page, ink, result } = await scan(t, `<button class="label" id="pay">${label}</button>`)
  assert.equal(await page.locator('#pay').evaluate((e) => e.scrollWidth - e.clientWidth), 0)
  assert.equal(ink.length, 1)
  assert.equal(ink[0].selector, '#pay')
  assert.equal(ink[0].confidence, 'Potential')
  assert.equal(ink[0].severity, 'Needs review')
  assert.match(ink[0].description, /top.*px.*bottom.*px/)
  assert.ok(!result.issues.some((i) => i.rule === 'tight-script-lines'))
  assert.ok(!JSON.stringify(ink).includes(label))
  assert.ok(result.review > 0)
})

test('normal wrapping, padding, visible ink and scroll containers avoid glyph warnings', async (t) => {
  const styles = [
    'line-height:1.6',
    'padding-block:36px',
    'overflow:visible',
    'overflow:auto',
    'overflow:clip;overflow-clip-margin:40px',
    'display:none',
  ]
  const { ink } = await scan(
    t,
    styles.map((style) => `<div class="label" style="${style}">${label}</div>`).join(''),
  )
  assert.deepEqual(ink, [])
})

test('a clipping ancestor counts, even when the leaf permits visible overflow', async (t) => {
  const { ink } = await scan(
    t,
    `<div style="overflow:clip"><span class="label" id="child"
    style="overflow:visible">${label}</span></div>`,
  )
  assert.deepEqual(
    ink.map((i) => i.selector),
    ['#child'],
  )
})

for (const size of [16, 24, 32]) {
  for (const spacing of ['normal', '.9']) {
    test(`no outer clipping warning for a tall middle line at ${size}px with ${spacing} line height`, async (t) => {
      const style = `white-space:pre;font-size:${size}px;line-height:${spacing};padding:8px`
      const { page, ink } = await scan(t, `<div class="label" style="${style}">x\nம்\nx</div>`)
      const tops = await page.locator('.label').evaluate((el) => {
        const node = el.firstChild
        const range = document.createRange()
        let start = 0
        return node.data.split('\n').map((line) => {
          range.setStart(node, start)
          range.setEnd(node, start + line.length)
          start += line.length + 1
          return range.getBoundingClientRect().top
        })
      })
      assert.equal(tops.length, 3)
      assert.ok(tops[0] < tops[1] && tops[1] < tops[2], 'expected three distinct lines')
      assert.deepEqual(ink, [])
    })
  }
}

test('respect disabled layout, hidden labels and unsupported vertical writing', async (t) => {
  const html = `<div class="label">${label}</div>`
  assert.deepEqual((await scan(t, html, { layout: false })).ink, [])
  assert.deepEqual(
    (
      await scan(
        t,
        `<div aria-hidden="true">${html}</div>
    <div class="label" style="writing-mode:vertical-rl">${label}</div>`,
      )
    ).ink,
    [],
  )
})

test('the live demo fixture clips visible pixels only after tightening the wrapping control', async (t) => {
  const p = await browser.newPage({ offline: true })
  t.after(() => p.close())
  await p.goto(new URL('../docs/index.html#lang=ta&scale=200&width=232', import.meta.url).href)
  const element = p.locator('#fixed')
  const detect = async () =>
    (await analyze(p, { layout: true })).issues.filter(
      (issue) => issue.selector === '#fixed' && issue.rule === 'glyph-clip',
    )
  const overflow = async (value) =>
    element.evaluate((el, v) => {
      el.style.overflow = v
    }, value)
  const crop = async () => {
    const { x, y, width, height } = await element.boundingBox()
    return p.screenshot({ clip: { x, y: y - 16, width, height: height + 32 } })
  }
  await overflow('hidden')
  assert.equal((await detect()).length, 0)
  const normal = await crop()
  await overflow('visible')
  assert.ok(normal.equals(await crop()))
  await element.evaluate((el) =>
    Object.assign(el.style, { lineHeight: '.7', padding: '0', overflow: 'hidden' }),
  )
  assert.equal((await detect()).length, 1)
  const tight = await crop()
  await overflow('visible')
  assert.ok(!tight.equals(await crop()))
  assert.equal((await detect()).length, 0)
})

test('bounded ink measurement leaves the fallback review available', async (t) => {
  const { ink, result } = await scan(t, '<p class="label">' + label.repeat(30) + '</p>')
  assert.deepEqual(ink, [])
  assert.ok(result.issues.some((i) => i.rule === 'tight-script-lines'))
})

test('single-line side overhang is checked separately from vertical clipping', async t => {
  for (const [text, side] of [['j\u0301ay', 'left'], ['leaf\u0301', 'right']]) {
    const style = 'width:max-content;font:italic 64px/2 serif;white-space:nowrap'
    const { page, ink } = await scan(t, '<div class="label" style="' + style + '">' + text + '</div>')
    const overhang = await page.locator('.label').evaluate((el, side) => {
      const ctx = document.createElement('canvas').getContext('2d')
      ctx.font = 'italic 64px serif'
      const m = ctx.measureText(el.textContent)
      return side === 'left' ? m.actualBoundingBoxLeft : m.actualBoundingBoxRight - m.width
    }, side)
    if (overhang > 1.5) {
      assert.equal(ink.length, 1)
      assert.match(ink[0].description, new RegExp(side + ' [1-9]'))
    }
    for (const fix of ['padding-inline:24px', 'overflow:visible', 'overflow:auto']) {
      const padded = await scan(t, '<div class="label" style="' + style + ';' + fix + '">' + text + '</div>')
      assert.deepEqual(padded.ink, [])
    }
  }
})

test('Arabic RTL single-line side clipping agrees with outside pixel strips and padded control', async t => {
  const page = await browser.newPage({ offline: true, viewport: { width: 800, height: 600 } })
  t.after(() => page.close())
  const text = 'المرور'
  const strip = 24
  for (const pad of [0, 24]) {
    await page.setContent(`<!doctype html><html lang="ar" dir="rtl"><title>Arabic Ink</title>
      <style>
        body { margin: 80px; background: #fff; color: #000; }
        .parent { width: 120px; }
        .label { display: inline-block; width: max-content; font: italic 64px/2 serif;
          white-space: nowrap; padding-inline: ${pad}px; border: 0; overflow: hidden; }
      </style>
      <body><div class="parent"><div class="label" id="ar" lang="ar" dir="rtl">${text}</div></div></body></html>`)
    const target = page.locator('#ar')
    await page.evaluate(() => document.fonts.ready)
    const box = await target.boundingBox()
    const leftClip = { x: Math.max(0, box.x - strip), y: box.y, width: strip, height: box.height }
    const rightClip = { x: box.x + box.width, y: box.y, width: strip, height: box.height }

    await target.evaluate((el) => { el.style.overflow = 'hidden' })
    const leftHidden = await page.screenshot({ clip: leftClip })
    const rightHidden = await page.screenshot({ clip: rightClip })
    const hiddenInk = (await analyze(page, { layout: true, accessibility: false })).issues.filter(
      (i) => i.rule === 'glyph-clip',
    )

    await target.evaluate((el) => { el.style.overflow = 'visible' })
    assert.deepEqual(await target.boundingBox(), box)
    const leftVisible = await page.screenshot({ clip: leftClip })
    const rightVisible = await page.screenshot({ clip: rightClip })
    const visibleInk = (await analyze(page, { layout: true, accessibility: false })).issues.filter(
      (i) => i.rule === 'glyph-clip',
    )

    const leftChanged = !leftHidden.equals(leftVisible)
    const rightChanged = !rightHidden.equals(rightVisible)
    assert.deepEqual(visibleInk, [])

    if (pad === 0) {
      const overhang = await target.evaluate((el) => {
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.font = 'italic 64px serif'
        ctx.direction = 'rtl'
        const m = ctx.measureText(el.textContent)
        return {
          left: m.actualBoundingBoxLeft - m.width,
          right: m.actualBoundingBoxRight,
        }
      })
      if (overhang.left > 1.5 || overhang.right > 1.5) {
        assert.equal(hiddenInk.length, 1)
        if (overhang.left > 1.5) {
          assert.equal(leftChanged, true)
          assert.match(hiddenInk[0].description, /left [1-9]/)
        }
        if (overhang.right > 1.5) {
          assert.equal(rightChanged, true)
          assert.match(hiddenInk[0].description, /right [1-9]/)
        }
      }
    } else {
      assert.equal(leftChanged, false)
      assert.equal(rightChanged, false)
      assert.deepEqual(hiddenInk, [])
    }
  }
})
