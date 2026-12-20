import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');
const MEDIA_EXT_RE = /\.(mp3|m4a|webm|mp4|opus|ogg|aac|flac|wav|mkv|avi)$/i;

async function walkFiles(dir) {
  const results = [];
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return results;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      results.push(...(await walkFiles(full)));
    } else if (ent.isFile()) {
      const st = await fs.stat(full).catch(() => null);
      results.push({ path: full, size: st?.size ?? 0 });
    }
  }
  return results;
}

async function main() {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'potlyfy-runtime-verify-'));
  const consoleErrors = [];
  const pageErrors = [];
  let electronApp = null;

  try {
    electronApp = await electron.launch({
      executablePath: electronPath,
      cwd: PROJECT_ROOT,
      args: ['.', `--user-data-dir=${userDataDir}`],
      env: {
        ...process.env,
        NODE_ENV: 'production'
      }
    });

    const page = await electronApp.firstWindow();
    const httpErrors = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('response', res => {
      if (res.status() >= 400) {
        httpErrors.push({
          status: res.status(),
          url: res.url().slice(0, 120),
          reqHeaders: res.request().headers()
        });
      }
    });
    page.on('pageerror', err => {
      pageErrors.push(String(err));
    });

    // 1. Wait for Home view to hydrate
    await page.waitForSelector('main.main-scroll', { timeout: 25_000 });
    await page.waitForFunction(
      () => document.querySelectorAll('main.main-scroll section.shelf').length > 0,
      null,
      { timeout: 30_000 }
    );
    const homeShelvesCount = await page.locator('main.main-scroll section.shelf').count();

    // 2. Rapid page switching check (Explorar -> Biblioteca -> Início -> Explorar)
    await page.getByRole('button', { name: 'Explorar', exact: true }).click();
    await page.getByRole('button', { name: 'Biblioteca', exact: true }).click();
    await page.getByRole('button', { name: 'Início', exact: true }).click();
    await page.getByRole('button', { name: 'Explorar', exact: true }).click();

    await page.waitForFunction(
      () => {
        const activeNav = document.querySelector('.sidebar-nav .nav-item.active .nav-title');
        return activeNav?.textContent?.trim() === 'Explorar';
      },
      null,
      { timeout: 15_000 }
    );
    // Give any lagging prior requests a moment and assert Explorar remained active
    await page.waitForTimeout(1500);
    const finalActiveNav = await page.locator('.sidebar-nav .nav-item.active .nav-title').textContent();
    if (finalActiveNav?.trim() !== 'Explorar') {
      throw new Error(`Expected active nav 'Explorar' after rapid switching, got '${finalActiveNav}'`);
    }

    // Wait for Explorar shelves to load (or check content)
    await page.waitForFunction(
      () =>
        document.querySelectorAll('main.main-scroll section.shelf').length > 0 ||
        document.querySelector('main.main-scroll [role="alert"]') !== null,
      null,
      { timeout: 25_000 }
    );

    // 3. Search for a track with official music video for real playback + Capa <-> Clipe switch
    const searchInput = page.getByLabel(/buscar músicas/i);
    await searchInput.fill('Daft Punk One More Time');
    await searchInput.press('Enter');

    await page.waitForFunction(
      () => document.querySelectorAll('main.main-scroll .track-row').length > 0,
      null,
      { timeout: 25_000 }
    );

    // Click first track result to play real stream
    const firstTrackTitle = page.locator('main.main-scroll .track-row .track-title-btn').first();
    const playedTitle = (await firstTrackTitle.textContent())?.trim() || '';
    await firstTrackTitle.click();

    // Wait for real playback: currentTime > 0.5 and !paused on active master media element
    try {
      await page.waitForFunction(
        () => {
          const audio = document.querySelector('audio');
          const fbVideo = document.querySelector('video[playsinline]:not(.expanded-video)');
          const aReady = audio && audio.getAttribute('src') && !audio.paused && audio.currentTime > 0.5;
          const vReady = fbVideo && fbVideo.getAttribute('src') && !fbVideo.paused && fbVideo.currentTime > 0.5;
          return Boolean(aReady || vReady);
        },
        null,
        { timeout: 35_000 }
      );
    } catch (waitErr) {
      const diag = await page.evaluate(() => {
        const audio = document.querySelector('audio');
        const fbVideo = document.querySelector('video[playsinline]:not(.expanded-video)');
        const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map(el => el.textContent);
        const miniTitle = document.querySelector('.mini-title')?.textContent;
        return {
          miniTitle,
          alerts,
          audio: audio
            ? {
                hasSrc: Boolean(audio.getAttribute('src')),
                srcPrefix: (audio.getAttribute('src') || '').slice(0, 80),
                paused: audio.paused,
                currentTime: audio.currentTime,
                readyState: audio.readyState,
                networkState: audio.networkState,
                error: audio.error ? { code: audio.error.code, message: audio.error.message } : null
              }
            : null,
          fbVideo: fbVideo
            ? {
                hasSrc: Boolean(fbVideo.getAttribute('src')),
                paused: fbVideo.paused,
                currentTime: fbVideo.currentTime,
                readyState: fbVideo.readyState,
                networkState: fbVideo.networkState,
                error: fbVideo.error ? { code: fbVideo.error.code, message: fbVideo.error.message } : null
              }
            : null
        };
      });
      console.error('PLAYBACK_DIAGNOSTIC:', JSON.stringify({ diag, httpErrors, consoleErrors, pageErrors }, null, 2));
      throw waitErr;
    }

    const getPlaybackSnapshot = async () =>
      page.evaluate(() => {
        const audio = document.querySelector('audio');
        const fb = document.querySelector('video[playsinline]:not(.expanded-video)');
        const clip = document.querySelector('video.expanded-video');
        const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map(el => el.textContent);
        const isFallback = Boolean(fb && fb.getAttribute('src'));
        const master = isFallback ? fb : audio;
        return {
          mode: isFallback ? 'fallback-muxed' : 'primary-dual',
          paused: master ? master.paused : true,
          currentTime: master ? master.currentTime : 0,
          duration: master ? master.duration : 0,
          hasAudioSrc: Boolean(audio?.getAttribute('src')),
          audioError: audio?.error ? { code: audio.error.code, message: audio.error.message } : null,
          hasClipEl: Boolean(clip),
          clipSrcPrefix: clip?.getAttribute('src')?.slice(0, 80) || null,
          clipError: clip?.error ? { code: clip.error.code, message: clip.error.message } : null,
          alerts
        };
      });

    const snapBeforeExpand = await getPlaybackSnapshot();

    // Expand player
    await page.locator('.mini-expand').click();
    await page.waitForSelector('.expanded-view', { timeout: 5_000 });

    const clipeTab = page.getByRole('tab', { name: 'Clipe' });
    const capaTab = page.getByRole('tab', { name: 'Capa' });
    const clipeEnabled = !(await clipeTab.isDisabled());

    let snapAfterClip = null;
    let snapAfterCover = null;
    if (clipeEnabled) {
      await clipeTab.click();
      await page.waitForTimeout(1500);
      snapAfterClip = await getPlaybackSnapshot();
      if (snapAfterClip.paused || snapAfterClip.currentTime <= snapBeforeExpand.currentTime) {
        throw new Error(
          `Audio interrupted on switch to Clipe: before=${JSON.stringify(snapBeforeExpand)}, afterClip=${JSON.stringify(snapAfterClip)}, httpErrors=${JSON.stringify(httpErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}`
        );
      }

      await capaTab.click();
      await page.waitForTimeout(1200);
      snapAfterCover = await getPlaybackSnapshot();
      if (snapAfterCover.paused || snapAfterCover.currentTime <= snapAfterClip.currentTime) {
        throw new Error(
          `Audio interrupted on switch back to Capa: afterClip=${JSON.stringify(snapAfterClip)}, afterCover=${JSON.stringify(snapAfterCover)}`
        );
      }
    }

    // 4. Verify keyboard & ARIA controls in live Electron runtime
    await page.keyboard.press('Control+Shift+P');
    await page.waitForSelector('[role="dialog"][aria-modal="true"]', { timeout: 5_000 });
    await page.keyboard.press('Escape');
    await page.waitForSelector('[role="dialog"]', { state: 'detached', timeout: 5_000 });

    const ariaCheck = await page.evaluate(() => {
      const vol = document.querySelector('.vol-track[role="slider"]');
      const wave = document.querySelector('canvas.potly-wave[role="slider"]');
      return {
        volNow: vol?.getAttribute('aria-valuenow'),
        waveNow: wave?.getAttribute('aria-valuenow'),
        waveMax: wave?.getAttribute('aria-valuemax')
      };
    });

    // 5. Measure Electron RAM & CPU metrics via app.getAppMetrics()
    const metrics = await electronApp.evaluate(async ({ app }) => {
      return app.getAppMetrics().map(m => ({
        pid: m.pid,
        type: m.type,
        memoryWorkingSetKB: m.memory?.workingSetSize ?? 0,
        memoryPrivateKB: m.memory?.privateBytes ?? 0,
        cpuPercent: m.cpu?.percentCPUUsage ?? 0
      }));
    });

    const totalWorkingSetMB = Number(
      (metrics.reduce((sum, m) => sum + m.memoryWorkingSetKB, 0) / 1024).toFixed(1)
    );
    const totalCpuPct = Number(metrics.reduce((sum, m) => sum + m.cpuPercent, 0).toFixed(2));

    // Close Electron cleanly before inspecting userData on disk
    await electronApp.close();
    electronApp = null;

    // 6. Inspect isolated temp userData directory for zero permanent media files
    const allFiles = await walkFiles(userDataDir);
    const mediaFiles = allFiles.filter(f => MEDIA_EXT_RE.test(f.path));
    const jsonCacheFiles = allFiles.filter(f => f.path.includes(`${path.sep}cache${path.sep}`) && f.path.endsWith('.json'));

    const report = {
      ok: consoleErrors.length === 0 && pageErrors.length === 0 && mediaFiles.length === 0,
      homeShelvesCount,
      finalActiveNav: finalActiveNav?.trim(),
      playedTitle,
      clipeEnabled,
      snapBeforeExpand,
      snapAfterClip,
      snapAfterCover,
      ariaCheck,
      consoleErrors,
      pageErrors,
      metrics,
      totalWorkingSetMB,
      totalCpuPct,
      userDataFileCount: allFiles.length,
      jsonCacheFileCount: jsonCacheFiles.length,
      permanentMediaFilesFound: mediaFiles
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
      process.exitCode = 1;
    }
  } finally {
    if (electronApp) {
      try {
        await electronApp.close();
      } catch {}
    }
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => {});
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
