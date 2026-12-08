import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { setTimeout } from 'node:timers/promises';

const [version, installer, portArgument] = process.argv.slice(2);
const port = Number(portArgument);
const delay = Number(process.env.TOOLKNIT_QA_UPDATE_CHUNK_DELAY ?? 15);
if (
  !/^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/.test(version) ||
  !installer || !Number.isInteger(port) || port < 1 || port > 65535 ||
  !Number.isInteger(delay) || delay < 0 || delay > 2000
) {
  throw new Error('Usage: node scripts/fixtures/serve-desktop-update.mjs VERSION INSTALLER PORT');
}
const details = await stat(installer);
if (!details.isFile()) throw new Error('Installer must be a file');
const sha256 = createHash('sha256');
for await (const chunk of createReadStream(installer)) sha256.update(chunk);
const digest = sha256.digest('hex');
const name = `toolknit-desktop_${version}_x64-setup.exe`;
const tag = `v${version}`;
const installerPath = `/release/${tag}/${name}`;
const releasePath = `/repos/ZihangDong/toolknit-desktop/releases/tags/${tag}`;
const tagPaths = [
  '/repos/ZihangDong/toolknit-desktop/tags',
  '/api/v5/repos/ZihangDong/toolknit-desktop/tags'
];
const tags = JSON.stringify([{ name: tag }]);
const metadata = JSON.stringify({
  tag_name: tag,
  draft: false,
  prerelease: false,
  published_at: '2026-12-08T00:00:00Z',
  assets: [{ name, size: details.size, state: 'uploaded', digest: `sha256:${digest}` }]
});

createServer(async (request, response) => {
  const path = request.url?.split('?', 1)[0];
  if (request.method !== 'GET') {
    response.writeHead(405).end();
  } else if (path === releasePath || tagPaths.includes(path)) {
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(path === releasePath ? metadata : tags);
  } else if (path === installerPath) {
    response.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Length': details.size
    });
    try {
      const source = createReadStream(installer, { highWaterMark: 256 * 1024 });
      await pipeline(source, async function* (chunks) {
        for await (const chunk of chunks) {
          await setTimeout(delay);
          yield chunk;
        }
      }, response);
    } catch (error) {
      if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') response.destroy(error);
    }
  } else {
    response.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => {
  console.log(JSON.stringify({ origin: `http://127.0.0.1:${port}`, tag, installerPath, releasePath, bytes: details.size, digest }));
});
