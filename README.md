<div align="center">

<img src="public/brand/single-p-horizontal-silver.svg" alt="ProPixel Studio" width="560">

**One dark, precise studio for photos, video, sound and illustration.**

Seven apps that share your files, your monitors and one clean interface.

[**Download**](../../releases/latest) · [What is inside](#what-is-inside) · [Tested on](#tested-on) · [Build it yourself](#build-it-yourself)

[![Build and test](../../actions/workflows/build.yml/badge.svg)](../../actions/workflows/build.yml)

<img src="docs/screens/launcher.jpg" alt="The ProPixel Studio launcher with eight brushed metal icons" width="100%">

</div>

## Your apps, on your monitors

Pick a tool, or arrange a whole workspace first. The map shows your monitors as they really stand on your desk. Drag an app onto each one, split a monitor between several apps, and save the layout. You can switch layouts later from the menu in every window.

<img src="docs/screens/arrange.jpg" alt="Choosing an app for each of three monitors" width="100%">

## What is inside

### Image Viewer
Made to be your default viewer. Opens photos, camera RAW, HEIC, PSD, EXR, SVG and more, with ratings, a grid, side-by-side comparison, white balance and full colour control. The slideshow can show a different picture on every monitor, the same one on all of them, or one picture across the whole desk.

<img src="docs/screens/image-viewer.jpg" alt="Image Viewer" width="100%">

### Image Editor
A Library to sort a shoot, Develop for RAW and colour, and Layers for retouching. Curves, colour grading, masks, looks, snapshots, copy and paste of adjustments, brushes, selections, a remove tool, text, blend modes, adjustment layers, and Photoshop files in and out.

<img src="docs/screens/image-editor.jpg" alt="Image Editor, Develop" width="100%">

### Video Editor
A real timeline with as many tracks as you need. Titles, transitions, keyframes, speed, green screen, adjustment clips, subtitles, sound mixing, and a Colour page with scopes and white balance. Exports straight from the original files.

<img src="docs/screens/video-editor.jpg" alt="Video Editor, Edit page" width="100%">
<img src="docs/screens/colour.jpg" alt="Video Editor, Colour page with an RGB parade" width="100%">

### Sound Studio
**Make** is a grid of coloured squares: click some, press play, and you have a song. Sound effects and recording work the same simple way. **Studio** is the other half: tracks, notes, a mixer, effects, loudness targets, and speaker layouts up to 7.1.4. It can also take the sound out of any video, however long.

<img src="docs/screens/sound-make.jpg" alt="Sound Studio, Make" width="100%">
<img src="docs/screens/sound-studio.jpg" alt="Sound Studio, Studio with the mixer" width="100%">

### Illustrator
Pen, shapes, pencil, brush, text, gradients, layers, joining and cutting shapes, and tracing a picture into clean vector artwork. Saves SVG, PDF and PNG.

<img src="docs/screens/illustrator.jpg" alt="A photo traced into shapes in Illustrator" width="100%">

### Video Viewer
Plays the formats your phone gives up on. Subtitles, chapters, frame stepping, an equaliser, volume boost, picture and white balance controls, looping, saving a frame, and cutting or converting without opening an editor.

### Webcam Studio
Records your camera, your screen, or both, with live colour, backgrounds, a name on screen, a teleprompter and safe recording that survives a crash.

### Everywhere
- **Simple and Pro.** Every app starts simple. One switch brings out everything else.
- **The Shelf.** Drop a file on it in one app and pick it up in any other, on any monitor.
- **Send to.** Move a picture, clip or sound straight into another app.
- **White balance and RAW** in every app that shows a picture.

## In your pocket

The same seven apps, laid out for a phone.

<img src="docs/screens/phone.jpg" alt="ProPixel Studio on a phone: launcher, Image Viewer, Image Editor, Video Editor and Sound Studio" width="100%">

## Download

Everything is on the [releases page](../../releases/latest). Nothing needs installing on a computer.

| System | File | How to start it |
| --- | --- | --- |
| Windows 10 and 11 | `Windows-Portable.exe` | Double-click. Settings stay in a folder beside it. Windows may show a blue "protected your PC" box because the file is not signed: choose **More info**, then **Run anyway**. |
| Windows, starts faster | `win-x64.zip` | Unpack it, then open `ProPixel Studio.exe`. |
| Mac | `Mac-arm64.zip` for Apple silicon, `Mac-x64.zip` for Intel | Unpack, open it once, then allow it in **System Settings, Privacy & Security, Open Anyway**. |
| Linux | `Linux-x86_64.AppImage` or `Linux-x64.tar.gz` | Make the AppImage executable and open it. |
| Android 10 and later | `Android.apk` | Open it on the phone and allow installing from that source. |
| iPhone | `iPhone-unsigned.ipa` | Apple only installs signed apps. Sign it with your own Apple account in a tool such as Xcode. |

To make it your viewer, open **Studio Settings** and choose **Make it my viewer**.

## Formats

| | Opens | Saves |
| --- | --- | --- |
| **Pictures** | JPEG, PNG, WebP, AVIF, HEIC, TIFF, PSD, EXR, HDR, GIF, SVG, JPEG XL, JPEG 2000 and more, plus RAW such as DNG, CR2, CR3, NEF, ARW, RAF, RW2, ORF | JPEG, PNG, WebP, TIFF, PSD, SVG, PDF |
| **Video** | MP4, MOV, MKV, WebM, AVI, MXF, MPEG, WMV and more, with H.264, H.265, AV1, VP9, ProRes, DNxHR | H.264, H.265, AV1, VP9, ProRes 422 HQ, ProRes 4444, DNxHR, CineForm, FFV1, GIF |
| **Sound** | WAV, MP3, FLAC, AAC, Ogg, Opus, AC-3, E-AC-3 and more | WAV up to 32-bit float and 12 channels, FLAC, MP3, AAC, Opus, Ogg, Apple Lossless, AC-3, E-AC-3 |

The formats list in Studio Settings shows what your own device can do. Phones use their built-in video chip, so they save H.264 or H.265 when the phone offers it.

**About Dolby Atmos.** Sound Studio mixes in 7.1.4, the speaker layout Atmos rooms use, and exports it as a 12-channel WAV. It does not make Dolby Atmos files, and it is not licensed or certified by Dolby.

## Tested on

Every change is built and tested automatically by [GitHub Actions](../../actions/workflows/build.yml), on the finished packages rather than on the source code.

| System | What was tested | Not tested yet |
| --- | --- | --- |
| **Windows** (Windows Server, 64-bit) | All seven apps, three monitors, recording, playing, editing, exporting | NVIDIA, AMD and Intel video encoders |
| **Linux** (Ubuntu, 64-bit) | The same tests | Other distributions |
| **Mac** (Apple silicon) | The same tests, except window positions on several monitors | The Intel download is built but has not been run |
| **Android** (emulated phone) | Every app opens, a photo opens from another app, a picture saves to the gallery | A real phone |
| **iPhone** | The app starts on a simulated iPhone. In Safari's engine at phone size, every app opens and a film exports | A real iPhone, which needs a signed build |

The test machines have no graphics card, no speakers and no real camera, so colour on a real screen, sound by ear and speed on real hardware still need people. If something is off on yours, please [open an issue](../../issues).

## Build it yourself

You need [Node.js](https://nodejs.org) 24 or later.

```bash
npm ci
npm start                               # build and open
node tests/run.mjs                      # run every test
npm run tools -- win32 x64              # fetch ffmpeg for a system: win32, linux or darwin
npm run package -- --win --x64          # package it into "OS Release Packages"
```

| Folder | Holds |
| --- | --- |
| `src/apps` | The seven apps |
| `src/core` | Colour engine, formats, media, shared interface |
| `src/shell` | Launcher, monitor layouts, settings |
| `electron` | Windows, Mac and Linux |
| `mobile` | Android and iPhone |
| `tests` | Tests that drive the real program |

## Licence

ProPixel Studio is [MIT licensed](LICENSE). It is packaged with other software, including FFmpeg under the GPL. See [THIRD-PARTY.md](THIRD-PARTY.md).
