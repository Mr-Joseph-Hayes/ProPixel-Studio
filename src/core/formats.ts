export type Kind = 'image' | 'raw' | 'video' | 'audio' | 'vector' | 'project' | 'other';
const set = (s: string) => new Set(s.split(' '));
export const RAW = set('dng cr2 cr3 crw nef nrw arw sr2 srf raf rw2 rwl orf pef ptx srw x3f 3fr fff iiq mef mos mrw erf kdc dcr raw gpr');
export const IMAGE = set(
  'jpg jpeg jpe jfif png apng webp gif bmp avif ico tif tiff heic heif hif psd psb jxl exr hdr tga dds jp2 j2k jpf dpx pcx ppm pgm pbm pnm pam xbm qoi sgi',
);
export const VIDEO = set('mp4 m4v mov mkv webm avi wmv flv mpg mpeg m2ts mts ts 3gp 3g2 ogv vob mxf asf divx rm rmvb f4v y4m');
export const AUDIO = set('mp3 wav flac m4a aac ogg oga opus wma aif aiff ac3 eac3 dts thd amr ape mka caf au');
export const VECTOR = set('svg');
export const PROJECT = set('ppphoto ppfilm ppsound ppart');
export const NATIVE_IMAGE = set('jpg jpeg jpe jfif png apng webp gif bmp avif ico svg');
export const ext = (n: string) => (/\.([^.\\/]+)$/.exec(n)?.[1] ?? '').toLowerCase();
export function kindOf(name: string): Kind {
  const e = ext(name);
  return RAW.has(e)
    ? 'raw'
    : IMAGE.has(e)
      ? 'image'
      : VIDEO.has(e)
        ? 'video'
        : AUDIO.has(e)
          ? 'audio'
          : VECTOR.has(e)
            ? 'vector'
            : PROJECT.has(e)
              ? 'project'
              : 'other';
}
const list = (...s: Set<string>[]) => s.flatMap((x) => [...x]);
export const FILTERS = {
  pictures: { name: 'Pictures and RAW', extensions: list(IMAGE, RAW, VECTOR) },
  video: { name: 'Video', extensions: list(VIDEO) },
  audio: { name: 'Sound', extensions: list(AUDIO) },
  media: { name: 'Video, sound and pictures', extensions: list(VIDEO, AUDIO, IMAGE, RAW) },
  all: { name: 'All files', extensions: ['*'] },
};

/** Export presets, grouped by the quality people actually choose between. */
export interface VideoPreset {
  id: string;
  group: string;
  name: string;
  note: string;
  ext: string;
  video: string[];
  audio: string[];
  needs: string;
  pro?: boolean;
  alpha?: boolean;
}
const AAC = ['-c:a', 'aac', '-b:a', '320k'],
  PCM = ['-c:a', 'pcm_s24le'];
export const VIDEO_PRESETS: VideoPreset[] = [
  {
    id: 'share',
    group: 'Share',
    name: 'H.264 small',
    note: 'Plays everywhere. Best for messages and email.',
    ext: 'mp4',
    video: ['-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    audio: ['-c:a', 'aac', '-b:a', '192k'],
    needs: 'libx264',
  },
  {
    id: 'web',
    group: 'Share',
    name: 'H.264 high',
    note: 'Plays everywhere. Best for YouTube and social media.',
    ext: 'mp4',
    video: ['-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    audio: AAC,
    needs: 'libx264',
  },
  {
    id: 'vp9',
    group: 'Share',
    name: 'VP9 WebM',
    note: 'For websites. Small file, no licence fees.',
    ext: 'webm',
    video: ['-c:v', 'libvpx-vp9', '-crf', '28', '-b:v', '0', '-row-mt', '1', '-cpu-used', '3', '-pix_fmt', 'yuv420p'],
    audio: ['-c:a', 'libopus', '-b:a', '192k'],
    needs: 'libvpx-vp9',
  },
  {
    id: 'gif',
    group: 'Share',
    name: 'Animated GIF',
    note: 'Short silent loops.',
    ext: 'gif',
    video: ['-filter_complex', '[0:v]fps=15,scale=min(640\\,iw):-2:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse'],
    audio: ['-an'],
    needs: 'gif',
  },
  {
    id: 'hevc',
    group: 'High quality',
    name: 'H.265 (HEVC) 10-bit',
    note: 'About half the size of H.264. For TVs and recent phones.',
    ext: 'mp4',
    video: ['-c:v', 'libx265', '-preset', 'medium', '-crf', '19', '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'],
    audio: AAC,
    needs: 'libx265',
  },
  {
    id: 'hevc-nv',
    group: 'High quality',
    name: 'H.265 on NVIDIA',
    note: 'Fast export on your graphics card.',
    ext: 'mp4',
    video: ['-c:v', 'hevc_nvenc', '-preset', 'p6', '-cq', '20', '-pix_fmt', 'p010le', '-tag:v', 'hvc1'],
    audio: AAC,
    needs: 'hevc_nvenc',
  },
  {
    id: 'h264-nv',
    group: 'High quality',
    name: 'H.264 on NVIDIA',
    note: 'Fastest export on your graphics card.',
    ext: 'mp4',
    video: ['-c:v', 'h264_nvenc', '-preset', 'p6', '-cq', '19', '-pix_fmt', 'yuv420p', '-movflags', '+faststart'],
    audio: AAC,
    needs: 'h264_nvenc',
  },
  {
    id: 'av1',
    group: 'High quality',
    name: 'AV1',
    note: 'Smallest files. Slow to export.',
    ext: 'mp4',
    video: ['-c:v', 'libsvtav1', '-preset', '6', '-crf', '28', '-pix_fmt', 'yuv420p10le'],
    audio: ['-c:a', 'libopus', '-b:a', '256k'],
    needs: 'libsvtav1',
  },
  {
    id: 'av1-aom',
    group: 'High quality',
    name: 'AV1 (libaom)',
    note: 'Smallest files. Very slow to export.',
    ext: 'mp4',
    video: ['-c:v', 'libaom-av1', '-crf', '28', '-b:v', '0', '-cpu-used', '6', '-row-mt', '1', '-pix_fmt', 'yuv420p10le'],
    audio: ['-c:a', 'libopus', '-b:a', '256k'],
    needs: 'libaom-av1',
  },
  {
    id: 'prores',
    group: 'Editing master',
    name: 'ProRes 422 HQ',
    note: 'For handing to another editor. Large files.',
    ext: 'mov',
    video: ['-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le'],
    audio: PCM,
    needs: 'prores_ks',
  },
  {
    id: 'prores4',
    group: 'Editing master',
    name: 'ProRes 4444 with transparency',
    note: 'Keeps see-through areas for titles and effects.',
    ext: 'mov',
    video: ['-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le'],
    audio: PCM,
    needs: 'prores_ks',
    alpha: true,
  },
  {
    id: 'dnxhr',
    group: 'Editing master',
    name: 'DNxHR HQX',
    note: 'Avid and Resolve friendly, 10-bit.',
    ext: 'mov',
    video: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hqx', '-pix_fmt', 'yuv422p10le'],
    audio: PCM,
    needs: 'dnxhd',
  },
  {
    id: 'cineform',
    group: 'Editing master',
    name: 'CineForm',
    note: 'GoPro editing format, 10-bit.',
    ext: 'mov',
    video: ['-c:v', 'cfhd', '-quality', 'film1', '-pix_fmt', 'yuv422p10le'],
    audio: PCM,
    needs: 'cfhd',
  },
  {
    id: 'ffv1',
    group: 'Archive',
    name: 'FFV1 lossless',
    note: 'Nothing is lost. For long-term storage.',
    ext: 'mkv',
    video: ['-c:v', 'ffv1', '-level', '3', '-g', '1', '-pix_fmt', 'yuv444p'],
    audio: ['-c:a', 'flac'],
    needs: 'ffv1',
  },
];
export interface AudioPreset {
  id: string;
  group: string;
  name: string;
  note: string;
  ext: string;
  args: string[];
  needs: string;
  pro?: boolean;
}
export const AUDIO_PRESETS: AudioPreset[] = [
  {
    id: 'mp3',
    group: 'Share',
    name: 'MP3 320',
    note: 'Plays everywhere.',
    ext: 'mp3',
    args: ['-c:a', 'libmp3lame', '-b:a', '320k'],
    needs: 'libmp3lame',
  },
  { id: 'aac', group: 'Share', name: 'AAC 256', note: 'For phones and iTunes.', ext: 'm4a', args: ['-c:a', 'aac', '-b:a', '256k'], needs: 'aac' },
  {
    id: 'opus',
    group: 'Share',
    name: 'Opus 160',
    note: 'Best sound for its size.',
    ext: 'opus',
    args: ['-c:a', 'libopus', '-b:a', '160k', '-ar', '48000'],
    needs: 'libopus',
  },
  {
    id: 'ogg',
    group: 'Share',
    name: 'Ogg Vorbis',
    note: 'Common in games.',
    ext: 'ogg',
    args: ['-c:a', 'libvorbis', '-q:a', '7'],
    needs: 'libvorbis',
  },
  {
    id: 'wav16',
    group: 'Studio',
    name: 'WAV 16-bit',
    note: 'CD quality.',
    ext: 'wav',
    args: ['-c:a', 'pcm_s16le', '-ar', '44100'],
    needs: 'pcm_s16le',
  },
  { id: 'wav24', group: 'Studio', name: 'WAV 24-bit', note: 'Studio master.', ext: 'wav', args: ['-c:a', 'pcm_s24le'], needs: 'pcm_s24le' },
  {
    id: 'wav32',
    group: 'Studio',
    name: 'WAV 32-bit float',
    note: 'For more mixing later.',
    ext: 'wav',
    args: ['-c:a', 'pcm_f32le'],
    needs: 'pcm_f32le',
  },
  { id: 'flac', group: 'Archive', name: 'FLAC', note: 'Nothing is lost, half the size of WAV.', ext: 'flac', args: ['-c:a', 'flac'], needs: 'flac' },
  { id: 'alac', group: 'Archive', name: 'Apple Lossless', note: 'Lossless for Apple devices.', ext: 'm4a', args: ['-c:a', 'alac'], needs: 'alac' },
  {
    id: 'ac3',
    group: 'Surround',
    name: 'AC-3 5.1',
    note: 'For DVDs and home cinema receivers.',
    ext: 'ac3',
    args: ['-c:a', 'ac3', '-b:a', '640k'],
    needs: 'ac3',
  },
  {
    id: 'eac3',
    group: 'Surround',
    name: 'E-AC-3 5.1',
    note: 'For streaming boxes. This is not an Atmos file.',
    ext: 'eac3',
    args: ['-c:a', 'eac3', '-b:a', '768k'],
    needs: 'eac3',
  },
];
