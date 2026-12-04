// Records the Skill Manager demo: live terminal segments (real commands, output streamed
// into a terminal-styled page) and the real DSH WebUI, with captions and a visible cursor.
// Usage: DSH_HOME=/path/to/demo-home node scripts/demo/record.cjs  (see docs/demo.md)
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? 'playwright')
const { spawn } = require('node:child_process')
const path = require('node:path')

const DIR = __dirname
const OUT = process.env.DEMO_OUT ?? path.join(process.cwd(), 'demo-video')
const REPO = path.resolve(__dirname, '../..')
// The recorder installs, updates and uninstalls skills, so it only runs against an explicit, empty, throwaway
// DSH home. The home is resolved the way DSH resolves it (ADR-0003), checked, and passed to every child as is.
const fs = require('node:fs')
const os = require('node:os')
const { resolveDshHome } = require('@deepseek-ai/dsh-home-paths')
const real = p => { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }
const DSH_HOME = real(resolveDshHome(undefined, process.env))
if ((process.env.DSH_HOME ?? '').trim() === '' || DSH_HOME === real(resolveDshHome(undefined, {})) || DSH_HOME === real(os.homedir())) {
  console.error('Set DSH_HOME to a throwaway DSH home (not your normal DSH home); see docs/demo.md.')
  process.exit(2)
}
const skillsDir = path.join(DSH_HOME, 'skills')
if (fs.existsSync(skillsDir) && fs.readdirSync(skillsDir).length > 0) {
  console.error(`${skillsDir} is not empty; the demo starts from an empty skill directory (see docs/demo.md).`)
  process.exit(2)
}
const PORT = 18790
const W = 1280, H = 800
const env = { ...process.env, DSH_HOME, FORCE_COLOR: '0', NO_COLOR: '1' }
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;?]*[A-Za-z]`, 'g')
// Also hides the WebUI launch token: it authenticates a browser for the life of the DSH process.
const clean = s => s.replace(ANSI, '').replace(/\r(?!\n)/g, '\n').split(process.env.HOME).join('~').replace(/token=[\w-]+/g, 'token=••••••')
let activePage, activeContext, activeBrowser
/** The DSH WebUI process, stopped however the recording ends. */
let server
const sleep = ms => new Promise(r => setTimeout(r, ms * 1.25))

const overlay = () => {
  const install = () => {
    if (document.getElementById('demoCap') || !document.body) return
    const cap = document.createElement('div'); cap.id = 'demoCap'
    Object.assign(cap.style, { position: 'fixed', left: '50%', bottom: '22px', transform: 'translateX(-50%)', maxWidth: '88%', padding: '10px 22px', borderRadius: '10px', background: 'rgba(17,17,17,.86)', color: '#fff', font: '600 17px/1.4 -apple-system,"PingFang SC",sans-serif', zIndex: 2147483647, pointerEvents: 'none', textAlign: 'center', display: 'none' })
    document.body.appendChild(cap)
    const cur = document.createElement('div'); cur.id = '__cur'
    cur.innerHTML = '<svg width="22" height="28" viewBox="0 0 22 28"><path d="M2 2 L2 22 L7.5 17 L11 26 L14.5 24.5 L11 15.8 L18.5 15.8 Z" fill="#111" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'
    Object.assign(cur.style, { position: 'fixed', left: '-40px', top: '-40px', zIndex: 2147483647, pointerEvents: 'none', transition: 'transform .08s' })
    document.body.appendChild(cur)
    const blur = document.createElement('style'); blur.textContent = '[data-testid="skill-dir"]{filter:blur(5px)}'; document.head.appendChild(blur)
    window.demoCap = t => { cap.textContent = t; cap.style.display = t ? 'block' : 'none' }
    if (window.demoLastCap) window.demoCap(window.demoLastCap)
  }
  document.addEventListener('mousemove', e => { const c = document.getElementById('__cur'); if (c) { c.style.left = e.clientX - 2 + 'px'; c.style.top = e.clientY - 2 + 'px' } }, true)
  document.addEventListener('mousedown', () => { const c = document.getElementById('__cur'); if (c) c.style.transform = 'scale(.85)' }, true)
  document.addEventListener('mouseup', () => { const c = document.getElementById('__cur'); if (c) c.style.transform = '' }, true)
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install()
  new MutationObserver(install).observe(document.documentElement, { childList: true, subtree: true })
}

;(async () => {
  const browser = await chromium.launch(); activeBrowser = browser
  // The zh locale matches the Chinese captions; DSH follows the browser language when no preference is saved.
  const ctx = await browser.newContext({ locale: 'zh-CN', viewport: { width: W, height: H }, recordVideo: { dir: OUT, size: { width: W, height: H } } })
  activeContext = ctx
  await ctx.addInitScript(overlay)
  const page = await ctx.newPage(); activePage = page
  page.setDefaultTimeout(60000)

  const cap = async text => { await page.evaluate(t => { window.demoLastCap = t; window.demoCap?.(t) }, text).catch(() => {}) }
  const moveTo = async (x, y) => { await page.mouse.move(x, y, { steps: 18 }) }
  const click = async (loc, pause = 350) => {
    await loc.scrollIntoViewIfNeeded()
    const b = await loc.boundingBox()
    await moveTo(b.x + b.width / 2, b.y + b.height / 2); await sleep(pause)
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2)
  }

  // ---------- WebUI helpers ----------
  // The first visit in a fresh DSH home shows a preview notice (Continue) and may show a sign-in prompt (Escape).
  const dismissFirstRun = async () => {
    await page.getByRole('dialog').first().waitFor({ timeout: 8000 }).catch(() => {})
    for (let i = 0; i < 3 && await page.locator('[role=dialog]').count(); i++) {
      const cont = page.getByRole('dialog').getByRole('button', { name: /Continue|继续/ })
      if (await cont.count()) await click(cont.first()); else await page.keyboard.press('Escape')
      await sleep(800)
    }
  }
  const settings = () => page.getByRole('dialog').filter({ hasText: '通用设置' }).first()
  const navEntry = () => settings().getByText('技能', { exact: true }).first()
  const openSkills = async () => {
    await click(page.getByText(/^(More|更多)$/).last()); await sleep(700)
    await click(page.getByText(/^(Settings|设置)$/).first()); await sleep(1500)
    await click(navEntry()); await sleep(2000)
  }
  const dialog = name => page.getByRole('dialog', { name })

  // ---------- terminal helpers ----------
  const termPage = async () => { await page.goto('file://' + path.join(DIR, 'term.html')); await page.mouse.move(W + 10, H + 10) }
  const run = async (display, cmd, args, opts = {}) => {
    await page.evaluate(c => window.term.prompt(c), display)
    return new Promise((resolve, reject) => {
      const p = spawn(cmd, args, { env, cwd: opts.cwd ?? REPO })
      if (opts.server) server = p
      let all = ''
      let raw = ''
      let shown = 0
      let done = false
      // A deadline for a process that should announce readiness (the WebUI's launch URL).
      const deadline = opts.until && setTimeout(() => { if (!done) { done = true; reject(new Error(`${display} did not become ready`)) } }, 90000)
      const on = d => {
        raw += d.toString()
        // Only complete lines reach the screen and the readiness check: a chunk can end inside the token.
        const end = opts.until ? raw.lastIndexOf('\n') + 1 : raw.length
        if (end <= shown) return
        const chunk = clean(raw.slice(shown, end)); shown = end; all += chunk
        if (!done) page.evaluate(c => window.term.write(c), chunk).catch(() => {})
        const ready = opts.until && opts.until.exec(raw.slice(0, end))
        if (ready && !done) { done = true; clearTimeout(deadline); resolve({ p, all, ready: ready[0] }) }
      }
      p.stdout.on('data', on); p.stderr.on('data', on)
      p.on('error', error => { if (!done) { done = true; clearTimeout(deadline); reject(error) } })
      p.on('close', (code, signal) => {
        if (done) return
        clearTimeout(deadline)
        if (opts.until) { done = true; reject(new Error(`${display} exited (${signal ?? code}) before becoming ready`)); return }
        // A check that fails must not end in a recording that says everything passed.
        if (opts.check && (code !== 0 || signal !== null)) reject(new Error(`${display} exited with ${signal ?? code}`))
        else resolve({ p, all })
      })
    })
  }

  // ===== 1. Install the plugin =====
  await termPage()
  await cap('DSH 技能管理插件（dsh-skill-manager）演示 · DSH 0.2.2-rc.5')
  await sleep(3500)
  await cap('第 1 步：用 DSH 自带的插件命令安装插件（直接从 GitHub 仓库安装）')
  await sleep(1500)
  await run('dsh plugin --profile web add github:abmcar/dsh-skill-manager', 'dsh', ['plugin', '--profile', 'web', 'add', 'github:abmcar/dsh-skill-manager'], { check: true })
  await sleep(2500)
  await cap('peer 依赖提示无害：DSH 运行时会把这些平台包注入给插件')
  await sleep(3500)
  await cap('启动 DSH WebUI')
  // The raw launch URL keeps the token for page.goto; the terminal shows it masked.
  const { ready: url } = await run('dsh web --port 18790', 'dsh', ['--profile', 'web', '--no-open', '--port', String(PORT)], { until: /http:\/\/\S+token=\S+/, server: true })
  await sleep(2500)

  // ===== 2. Open the Skills page =====
  await page.goto(url.replace('~', process.env.HOME))
  await sleep(1500)
  await dismissFirstRun()
  await cap('插件在“设置”里注册了“技能”页面，界面用的是 DSH 自带的组件和样式')
  await openSkills()
  await cap('技能目录是 $DSH_HOME/skills，DSH 会直接从这里发现技能')
  await sleep(3500)

  // ===== 3. Instant search =====
  const search = page.getByRole('searchbox')
  const results = page.locator('[aria-label="搜索结果"] li')
  await cap('第 2 步：即时搜索 skills.sh：边输入边出结果（防抖、取消过期请求、5 分钟缓存）')
  await click(search); await sleep(400)
  await search.pressSequentially('react', { delay: 160 })
  await results.first().waitFor()
  await sleep(3500)
  await cap('每张卡片有名称、简介（只为屏幕上的行加载）、来源和安装量，名称链接到 skills.sh；长列表是虚拟滚动')
  await moveTo(800, 520)
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, 260); await sleep(450) }
  await sleep(1500)
  for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -400); await sleep(200) }
  await cap('换个关键词：当前列表立刻按新词收窄，新结果随后补齐')
  await search.click({ clickCount: 3 }); await sleep(300)
  await search.pressSequentially('pdf', { delay: 200 })
  await page.locator('li[aria-label="anthropics/skills/pdf"]').waitFor()
  await sleep(3000)

  // ===== 4. Install =====
  await cap('第 3 步：一键安装 anthropics/skills/pdf')
  const pdfRow = page.locator('li[aria-label="anthropics/skills/pdf"]')
  await click(pdfRow.getByRole('button', { name: /^安装 / }))
  await pdfRow.getByText('已安装').first().waitFor(); await sleep(2500)
  await cap('安装完成：这一行出现“已安装”标签。来源不是 GitHub 的结果，安装按钮会说明原因')
  await sleep(3000)
  const openaiRow = page.locator('li[aria-label="openai/skills/pdf"]')
  if (await openaiRow.count()) {
    await cap('再装 openai/skills/pdf：它也要用 pdf 文件夹，形成冲突，会先弹出确认，不会静默覆盖')
    await click(openaiRow.getByRole('button', { name: /^安装 / }))
    const conflict = dialog(/替换文件夹/)
    await conflict.waitFor(); await sleep(4500)
    await cap('这里选择取消，原来的 pdf 保持不变')
    await click(conflict.getByText('取消', { exact: true })); await sleep(2000)
  }
  await cap('再装一个 anthropics/skills/docx')
  await search.click({ clickCount: 3 }); await sleep(300)
  await search.pressSequentially('docx', { delay: 180 })
  const docxRow = page.locator('li[aria-label="anthropics/skills/docx"]')
  await docxRow.waitFor(); await sleep(1500)
  await click(docxRow.getByRole('button', { name: /^安装 / }))
  await docxRow.getByText('已安装').first().waitFor(); await sleep(2500)

  // ===== 5. Installed list =====
  await cap('第 4 步：“已安装”标签页列出本插件装的技能，含来源和安装时间')
  await click(page.getByRole('tab', { name: /已安装/ })); await sleep(5000)
  await cap('目录里不是本插件装的文件夹不会被列出，也不会被改动')
  await sleep(3000)

  // ===== 5b. DSH picks the skills up =====
  await cap('DSH 不用重启就能发现新技能：打开新会话，输入 / 就能看到 pdf 和 docx')
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await dismissFirstRun()
  const composer = page.locator('[contenteditable=true], textarea').first()
  await click(composer); await sleep(500)
  await composer.pressSequentially('/pdf', { delay: 220 }); await sleep(3500)
  await composer.press('ControlOrMeta+a'); await composer.press('Backspace'); await sleep(400)
  await composer.pressSequentially('/docx', { delay: 220 }); await sleep(3500)
  await composer.press('ControlOrMeta+a'); await composer.press('Backspace'); await sleep(800)

  // ===== 6. Stage an update + local edit in the terminal =====
  await cap('第 5 步：更新检查。先在终端里构造一个“有可用更新”的场景')
  await sleep(2000)
  await termPage(); await cap('第 5 步：更新检查。先在终端里构造一个“有可用更新”的场景')
  await sleep(1000)
  await run('node scripts/stage-update-available.mjs anthropics/skills/docx', 'node', ['scripts/stage-update-available.mjs', 'anthropics/skills/docx'], { check: true })
  await sleep(2500)
  await cap('脚本只改清单里记录的版本哈希，相当于 skills.sh 上的 docx 发布了新版本')
  await sleep(3500)
  await cap('再手动改一下 pdf 的 SKILL.md，模拟“本地修改”')
  await run("echo '<!-- my local note -->' >> $DSH_HOME/skills/pdf/SKILL.md", 'sh', ['-c', "echo '<!-- my local note -->' >> \"$DSH_HOME/skills/pdf/SKILL.md\""], { check: true })
  await sleep(2500)

  // ===== 7. Check for updates, badge, update all =====
  await page.goto(`http://127.0.0.1:${PORT}/`)
  await dismissFirstRun()
  await openSkills()
  await click(page.getByRole('tab', { name: /已安装/ })); await sleep(2000)
  await cap('后台会在启动约 10 秒后、之后每 6 小时静默检查一次；这里手动点“检查更新”')
  await click(page.getByRole('button', { name: '检查更新' }))
  await page.locator('li[aria-label="anthropics/skills/docx"]').getByText('有更新', { exact: true }).waitFor()
  await page.locator('li[aria-label="anthropics/skills/pdf"]').getByText('本地已修改', { exact: true }).waitFor(); await sleep(2500)
  await cap('docx 标出“有更新”，pdf 标出“本地已修改”；设置导航和标签页上出现更新数')
  const nb = await navEntry().boundingBox(); await moveTo(nb.x + nb.width / 2, nb.y + nb.height / 2); await sleep(2500)
  const tb = await page.getByRole('tab', { name: /已安装/ }).boundingBox(); await moveTo(tb.x + tb.width / 2, tb.y + tb.height / 2); await sleep(3000)
  await cap('“全部更新”：一次确认，列出所有要更新的技能，逐个原子替换')
  await click(page.getByRole('button', { name: /全部更新/ }))
  const plan = dialog(/个技能/)
  await plan.waitFor(); await sleep(4000)
  await click(plan.getByText('更新', { exact: true }))
  // Only a successful update may lead to the next caption.
  const summary = page.getByRole('status', { name: '全部更新结果' })
  await summary.waitFor()
  if (!(await summary.textContent()).includes('已更新 1 个，0 个未更新')) throw new Error(`Update all did not succeed: ${await summary.textContent()}`)
  await page.locator('li[aria-label="anthropics/skills/docx"]').getByText('有更新').waitFor({ state: 'detached' }); await sleep(2500)
  await cap('更新完成：docx 的“有更新”标签和更新数都消失了')
  await sleep(4000)

  // ===== 8. Uninstall =====
  await cap('第 6 步：卸载 pdf。它有本地修改，确认框会用醒目的提示说明这些修改会丢失')
  const pdfItem = page.locator('li[aria-label="anthropics/skills/pdf"]')
  await click(pdfItem.getByRole('button', { name: /^卸载 / }))
  const uninstall = dialog(/卸载「pdf」/)
  await uninstall.waitFor(); await sleep(4500)
  await click(uninstall.getByText('卸载', { exact: true }))
  await pdfItem.waitFor({ state: 'detached' }); await sleep(2500)
  await cap('文件夹和清单里的记录一起删除，列表只剩 docx')
  await sleep(3500)

  // ===== 9. Tests =====
  await termPage()
  await cap('第 7 步：测试结果（Vitest：Host 端逻辑 + React 组件）')
  await sleep(1200)
  await run('ls $DSH_HOME/skills', 'sh', ['-c', 'ls "$DSH_HOME/skills"'])
  await sleep(1500)
  await run('pnpm test', 'pnpm', ['test'], { check: true })
  await sleep(2000)
  await run('pnpm typecheck && pnpm lint', 'sh', ['-c', 'pnpm typecheck && pnpm lint'], { check: true })
  await cap('全部测试、类型检查和 lint 通过。仓库：github.com/abmcar/dsh-skill-manager')
  await sleep(6000)

  await page.close()
  console.log('video:', await page.video().path())
})().catch(async e => { console.error(e); try { await activePage?.screenshot({ path: path.join(OUT, 'fail.png') }) } catch {} process.exitCode = 1 })
  // However the run ends: finalize the video, free port 18790 for the next attempt.
  .finally(async () => {
    server?.kill()
    await activeContext?.close().catch(() => {})
    await activeBrowser?.close().catch(() => {})
  })
