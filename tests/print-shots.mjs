// Prints small copies of the test pictures into the build log, for looking at a run without downloading it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import ffmpeg from 'ffmpeg-static';

const [dir, width, ...names] = process.argv.slice(2);
if (!fs.existsSync(dir)) process.exit();
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.png') && (!names.length || names.includes(f.slice(0, -4))))) {
  const jpg = execFileSync(
    ffmpeg,
    ['-v', 'error', '-i', path.join(dir, f), '-vf', `scale=${width}:-2:flags=lanczos`, '-frames:v', '1', '-q:v', '6', '-f', 'mjpeg', 'pipe:1'],
    { maxBuffer: 1e8 },
  );
  console.log(`SHOT ${f} ${jpg.toString('base64')}`);
}
