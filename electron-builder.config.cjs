// Portable packages for Windows, Mac and Linux. Run `npm run tools -- <system> <arch>` first.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
// electron-builder has no setting for the start of its one-file version, so its template is swapped for ours.
fs.copyFileSync(
  path.join(__dirname, 'build/portable.nsi'),
  path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates/nsis/portable.nsi'),
);
const kinds = {
  Image: 'jpg jpeg jfif png webp gif bmp avif tif tiff heic heif psd jxl exr hdr tga dds jp2 svg dng cr2 cr3 nef arw raf rw2 orf pef srw',
  Video: 'mp4 m4v mov mkv webm avi wmv flv mpg mpeg m2ts mts ts 3gp ogv mxf',
  Sound: 'mp3 wav flac m4a aac ogg opus wma aiff ac3 eac3 caf',
  Project: 'ppphoto ppfilm ppsound ppart',
};
module.exports = {
  appId: 'studio.propixel.app',
  productName: 'ProPixel Studio',
  copyright: 'Copyright © 2026 Joseph Hayes',
  directories: { output: 'OS Release Packages', buildResources: 'build' },
  files: ['dist/**', 'dist-electron/**', 'package.json', '!node_modules'],
  // Everything the program needs at run time is already bundled into dist and dist-electron.
  npmRebuild: false,
  publish: null,
  electronLanguages: ['en-US', 'en-GB'],
  compression: 'normal',
  extraResources: [
    { from: 'vendor/${platform}-${arch}', to: 'bin', filter: ['**/*'] },
    { from: 'build/icon.png', to: 'icon.png' },
    { from: 'LICENSE', to: 'LICENSE.txt' },
    { from: 'THIRD-PARTY.md', to: 'THIRD-PARTY.md' },
  ],
  artifactName: 'ProPixel-Studio-${version}-${os}-${arch}.${ext}',
  win: { icon: 'build/icon.ico', target: ['portable', 'zip'] },
  portable: {
    splashImage: 'build/splash.bmp',
    artifactName: 'ProPixel-Studio-${version}-Windows-Portable.${ext}',
  },
  linux: {
    icon: 'build/icon.png',
    category: 'AudioVideo',
    target: ['AppImage', 'tar.gz'],
    executableName: 'propixel-studio',
    artifactName: 'ProPixel-Studio-${version}-Linux-${arch}.${ext}',
  },
  mac: {
    icon: 'build/icon-mac.png',
    category: 'public.app-category.photography',
    target: ['zip'],
    identity: '-', // Signed without a certificate: a Mac calls a program with no signature at all "damaged"
    hardenedRuntime: false,
    darkModeSupport: true,
    artifactName: 'ProPixel-Studio-${version}-Mac-${arch}.${ext}',
    extendInfo: {
      NSCameraUsageDescription: 'Webcam Studio records your camera when you turn it on.',
      NSMicrophoneUsageDescription: 'Sound Studio and Webcam Studio record your microphone when you turn it on.',
    },
  },
  fileAssociations: Object.entries(kinds).map(([name, ext]) => ({
    ext: ext.split(' '),
    name: `ProPixel ${name}`,
    role: name === 'Project' ? 'Editor' : 'Viewer',
  })),
  // Apple Silicon only starts programs that carry a signature. Without a paid certificate this is the free local kind.
  afterPack: async (c) => {
    if (c.electronPlatformName === 'darwin' && process.platform === 'darwin')
      execFileSync('codesign', ['--force', '--deep', '--sign', '-', `${c.appOutDir}/${c.packager.appInfo.productFilename}.app`], {
        stdio: 'inherit',
      });
  },
};
