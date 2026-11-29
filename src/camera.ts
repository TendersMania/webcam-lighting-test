export type CameraErrorKind = 'insecure' | 'unsupported' | 'denied' | 'not-found' | 'in-use' | 'unknown';

export class CameraError extends Error {
  constructor(public readonly kind: CameraErrorKind, message: string) {
    super(message);
  }
}

export const cameraErrorText: Record<CameraErrorKind, { title: string; body: string; steps: string[] }> = {
  insecure: {
    title: 'This page needs a secure connection',
    body: 'Browsers only allow camera access on HTTPS pages (or localhost).',
    steps: ['Open the site using an https:// address.'],
  },
  unsupported: {
    title: 'Your browser does not support camera access',
    body: 'This browser cannot share a camera with web pages.',
    steps: ['Try the latest Chrome, Edge, Firefox or Safari.', 'In-app browsers (inside social or chat apps) often block cameras. Open the page in your main browser.'],
  },
  denied: {
    title: 'Camera access was blocked',
    body: 'The test needs to see your camera. Your video stays on this device.',
    steps: [
      'Click the camera or lock icon in the address bar and allow the camera for this site.',
      'On macOS, also check System Settings > Privacy & Security > Camera for your browser.',
      'Then press "Try again".',
    ],
  },
  'not-found': {
    title: 'No camera found',
    body: "We couldn't find a camera connected to this device.",
    steps: ['Plug in your webcam, or check that a built-in camera is turned on.', 'Then press "Try again".'],
  },
  'in-use': {
    title: 'Your camera is being used by another app',
    body: 'Another app or browser tab has the camera, so it cannot be shared right now.',
    steps: ['Close Zoom, Teams, Meet, FaceTime or other tabs that might be using it.', 'Then press "Try again".'],
  },
  unknown: {
    title: 'The camera could not start',
    body: 'Something went wrong while starting your camera.',
    steps: ['Reload the page and try again.', 'If it keeps happening, restart your browser.'],
  },
};

export function classifyCameraError(err: unknown): CameraErrorKind {
  const name = (err as { name?: string } | null)?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
    case 'SecurityError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
    case 'OverconstrainedError':
      return 'not-found';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'in-use';
    case 'TypeError':
      return 'unsupported';
    default:
      return 'unknown';
  }
}

export async function openCamera(deviceId?: string): Promise<MediaStream> {
  if (!window.isSecureContext) throw new CameraError('insecure', 'Insecure context');
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported', 'getUserMedia unavailable');
  const video: MediaTrackConstraints = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    ...(deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'user' }),
  };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: false });
  } catch (err) {
    throw new CameraError(classifyCameraError(err), String(err));
  }
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all.filter((d) => d.kind === 'videoinput');
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}
