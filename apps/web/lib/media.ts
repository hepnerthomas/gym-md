/**
 * Turns the photos and videos a person picks into small JPEGs, in the browser.
 * Nothing full-size leaves the phone, and a video is never uploaded at all:
 * still frames are taken from it here and only those are sent.
 */

const LONGEST_EDGE = 1280;
const QUALITY = 0.78;

function toJpeg(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  const scale = Math.min(1, LONGEST_EDGE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  canvas.getContext('2d')?.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
}

async function shrinkPhoto(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const blob = await toJpeg(bitmap, bitmap.width, bitmap.height);
    bitmap.close();
    return blob;
  } catch {
    return null; // not a picture this browser can open
  }
}

/** Resolves when the element fires the event, or with false if it errors or takes too long. */
function waitFor(video: HTMLVideoElement, event: string, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean) => {
      clearTimeout(timer);
      video.removeEventListener(event, onEvent);
      video.removeEventListener('error', onError);
      resolve(ok);
    };
    const onEvent = () => done(true);
    const onError = () => done(false);
    const timer = setTimeout(() => done(false), timeoutMs);
    video.addEventListener(event, onEvent, { once: true });
    video.addEventListener('error', onError, { once: true });
  });
}

/**
 * Up to `count` still frames, spread evenly through the video. Returns none
 * when this browser cannot play the file (a codec it lacks, usually).
 */
async function framesFromVideo(file: File, count: number): Promise<Blob[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const frames: Blob[] = [];
  try {
    const loaded = waitFor(video, 'loadeddata', 15_000);
    video.src = url;
    video.load();
    if (!(await loaded)) return [];

    // Some recordings do not say how long they are until the player has looked at the end.
    if (!Number.isFinite(video.duration)) {
      const sought = waitFor(video, 'seeked', 8000);
      video.currentTime = 1e7;
      await sought;
    }
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    if (duration === 0 || video.videoWidth === 0) return [];

    for (let i = 0; i < count; i++) {
      const sought = waitFor(video, 'seeked', 6000);
      video.currentTime = (duration * (i + 0.5)) / count;
      if (!(await sought)) continue;
      const frame = await toJpeg(video, video.videoWidth, video.videoHeight);
      if (frame) frames.push(frame);
    }
    return frames;
  } catch {
    return frames;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
}

export interface PreparedMedia {
  images: Blob[];
  /** Files that could not be opened as a photo or played as a video. */
  unreadable: number;
}

/**
 * At most `limit` images from the chosen files. Photos come first; what is
 * left of the limit is shared out between the videos as frames.
 */
export async function prepareMedia(files: File[], limit: number): Promise<PreparedMedia> {
  const videos = files.filter((file) => file.type.startsWith('video/'));
  const photos = files.filter((file) => !file.type.startsWith('video/'));
  const images: Blob[] = [];
  let unreadable = 0;

  // Leave room for at least a few frames from each video.
  const photoLimit = Math.max(0, limit - Math.min(limit, videos.length * 4));
  for (const file of photos.slice(0, videos.length > 0 ? photoLimit : limit)) {
    const image = await shrinkPhoto(file);
    if (image) images.push(image);
    else unreadable++;
  }

  for (let i = 0; i < videos.length && images.length < limit; i++) {
    const share = Math.max(1, Math.floor((limit - images.length) / (videos.length - i)));
    const frames = await framesFromVideo(videos[i]!, share);
    if (frames.length === 0) unreadable++;
    images.push(...frames);
  }
  return { images: images.slice(0, limit), unreadable };
}
