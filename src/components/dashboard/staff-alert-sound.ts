import "client-only";

export type StaffAlertSound = "cleaning" | "guest_ready" | "help";

let audioContext: AudioContext | null = null;
let queuedSound: StaffAlertSound | null = null;

const SOUND_PRIORITY: Record<StaffAlertSound, number> = {
  cleaning: 1,
  help: 2,
  guest_ready: 3,
};

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const AudioContextClass =
    window.AudioContext ??
    (window as typeof window & { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioContextClass) return null;
  audioContext = new AudioContextClass();
  return audioContext;
}

function queueSound(sound: StaffAlertSound) {
  if (!queuedSound || SOUND_PRIORITY[sound] > SOUND_PRIORITY[queuedSound]) {
    queuedSound = sound;
  }
}

function playSequence(context: AudioContext, sound: StaffAlertSound) {
  const sequences: Record<StaffAlertSound, Array<[number, number, number]>> = {
    cleaning: [
      [659, 0, 0.2],
      [880, 0.24, 0.24],
    ],
    help: [
      [880, 0, 0.16],
      [1175, 0.2, 0.18],
      [880, 0.43, 0.24],
    ],
    guest_ready: [
      [988, 0, 0.17],
      [1319, 0.21, 0.2],
      [988, 0.46, 0.28],
    ],
  };
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 12;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.18;
  compressor.connect(context.destination);

  const startedAt = context.currentTime + 0.015;
  let sequenceEnd = startedAt;
  for (const [frequency, delay, duration] of sequences[sound]) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const toneStart = startedAt + delay;
    const toneEnd = toneStart + duration;
    oscillator.type = "triangle";
    oscillator.frequency.setValueAtTime(frequency, toneStart);
    gain.gain.setValueAtTime(0.0001, toneStart);
    gain.gain.exponentialRampToValueAtTime(0.42, toneStart + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, toneEnd);
    oscillator.connect(gain);
    gain.connect(compressor);
    oscillator.start(toneStart);
    oscillator.stop(toneEnd);
    sequenceEnd = Math.max(sequenceEnd, toneEnd);
  }
  window.setTimeout(
    () => compressor.disconnect(),
    Math.ceil((sequenceEnd - context.currentTime + 0.1) * 1000),
  );
}

function flushQueuedSound(context: AudioContext) {
  if (context.state !== "running" || !queuedSound) return;
  const sound = queuedSound;
  queuedSound = null;
  playSequence(context, sound);
}

export function armStaffAlertSound() {
  const context = getAudioContext();
  if (!context) return;
  void context
    .resume()
    .then(() => flushQueuedSound(context))
    .catch(() => undefined);
}

export function playStaffAlertSound(sound: StaffAlertSound) {
  const context = getAudioContext();
  if (!context) return;
  if (context.state === "running") {
    playSequence(context, sound);
    return;
  }
  queueSound(sound);
  armStaffAlertSound();
}
