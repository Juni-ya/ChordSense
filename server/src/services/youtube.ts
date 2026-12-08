import path from 'path';
import os from 'os';
import { exec } from 'child_process';
import { promisify } from 'util';
import type { VideoMetadata } from '../types/index.js';

import fs from 'fs/promises';
import fsSync from 'fs';

const execAsync = promisify(exec);

/**
 * Resolve the path to the yt-dlp binary with cross-platform fallbacks.
 */
function resolveYtDlp(): string {
  if (process.env.YTDLP_PATH) return process.env.YTDLP_PATH;

  if (process.platform === 'win32') {
    const userProfile = process.env.USERPROFILE || '';
    const pythonYtDlp = path.join(userProfile, 'AppData', 'Local', 'Programs', 'Python', 'Python313', 'Scripts', 'yt-dlp.exe');
    if (fsSync.existsSync(pythonYtDlp)) return pythonYtDlp;
  }

  return 'yt-dlp';
}

const YTDLP = resolveYtDlp();

/**
 * If YTDLP_COOKIES_BASE64 is set (e.g. on cloud hosts like Render where YouTube
 * blocks datacenter IPs), decode it to a temp file and return --cookies args.
 */
async function resolveCookiesArgs(): Promise<string[]> {
  const b64 = process.env.YTDLP_COOKIES_BASE64;
  if (!b64) return [];
  const cookiesPath = path.join(os.tmpdir(), 'yt-cookies.txt');
  if (!fsSync.existsSync(cookiesPath)) {
    await fs.writeFile(cookiesPath, Buffer.from(b64, 'base64').toString('utf8'), 'utf8');
  }
  return ['--cookies', `"${cookiesPath}"`];
}

/**
 * Extract audio from a YouTube video and save directly as M4A/WebM/MP3.
 * Uses native stream download to avoid requiring an external ffmpeg installation.
 * Returns the path to the downloaded audio file.
 */
export async function extractAudio(videoId: string): Promise<string> {
  const outputDir = path.join(os.tmpdir(), 'chordsense-audio');
  await fs.mkdir(outputDir, { recursive: true });

  const outputTemplate = path.join(outputDir, `${videoId}.%(ext)s`);
  const cookiesArgs = await resolveCookiesArgs();
  const clientStrategies = ['android,web', 'tv,ios', ''];
  let lastError: unknown;

  for (const clientArg of clientStrategies) {
    const args = [
      `"${YTDLP}"`,
      ...cookiesArgs,
      ...(clientArg ? ['--extractor-args', `"youtube:player_client=${clientArg}"`] : []),
      '-f', '"ba[ext=m4a]/ba/b"',
      '--no-playlist',
      '--no-warnings',
      '-o', `"${outputTemplate}"`,
      `"https://www.youtube.com/watch?v=${videoId}"`,
    ];
    const command = args.join(' ');

    try {
      console.log(`[youtube] Downloading audio for ${videoId} (client: ${clientArg || 'default'})...`);
      const { stderr } = await execAsync(command, { timeout: 120_000 });
      if (stderr && !stderr.includes('WARNING')) {
        console.warn(`[youtube] yt-dlp stderr: ${stderr}`);
      }

      // Locate the actual downloaded file (could be .m4a, .webm, or .mp3)
      const files = await fs.readdir(outputDir);
      const downloaded = files.find((f) => f.startsWith(videoId));
      if (!downloaded) {
        throw new Error(`Audio file for ${videoId} not found in output directory`);
      }

      const finalPath = path.join(outputDir, downloaded);
      console.log(`[youtube] Audio saved to ${finalPath}`);
      return finalPath;
    } catch (error) {
      lastError = error;
      console.warn(`[youtube] Client strategy "${clientArg || 'default'}" failed, trying next...`);
    }
  }

  throw new Error(
    `Failed to extract audio: ${lastError instanceof Error ? lastError.message : 'Unknown error'}.`
  );
}

/**
 * Get metadata for a YouTube video using yt-dlp.
 */
export async function getVideoMetadata(videoId: string): Promise<VideoMetadata> {
  const cookiesArgs = await resolveCookiesArgs();
  const clientStrategies = ['android,web', 'tv,ios', ''];
  for (const clientArg of clientStrategies) {
    const command = [
      `"${YTDLP}"`,
      ...cookiesArgs,
      ...(clientArg ? ['--extractor-args', `"youtube:player_client=${clientArg}"`] : []),
      '--dump-json',
      '--no-download',
      '--no-playlist',
      `"https://www.youtube.com/watch?v=${videoId}"`,
    ].join(' ');

    try {
      const { stdout } = await execAsync(command, { timeout: 30_000 });
      const info = JSON.parse(stdout);

      return {
        videoId,
        title: info.title || 'Unknown Title',
        artist: info.artist || info.uploader || undefined,
        duration: info.duration || 0,
      };
    } catch {
      // Try next strategy
    }
  }

  console.warn(`[youtube] Could not fetch metadata for ${videoId} with any client strategy`);
  return {
    videoId,
    title: 'Unknown Title',
    duration: 0,
  };
}
