export type TrackRef = { key: string; url: string };
export const MAX_PLACE_CHANNELS = 3;
export type PlaceChannel = `place${0 | 1 | 2}`;
export type Channel = "music" | "weather" | PlaceChannel;
export type VolumeBus = "music" | "ambience" | "weather";

const PLACE_CHANNELS: PlaceChannel[] = ["place0", "place1", "place2"];
const CHANNELS: Channel[] = ["music", "weather", ...PLACE_CHANNELS];

const MUSIC_TARGET_DBFS = -22;
/** Place layers sit under music; later place slots a touch quieter so accents don't dominate. */
const TARGET_DBFS: Record<Channel, number> = {
  music: MUSIC_TARGET_DBFS,
  weather: MUSIC_TARGET_DBFS - 11,
  place0: MUSIC_TARGET_DBFS - 8,
  place1: MUSIC_TARGET_DBFS - 10,
  place2: MUSIC_TARGET_DBFS - 12,
};
const MAX_NORM_GAIN = 4;
const FADE_SECONDS = 2;
/** Music tracks aren't made as seamless loops, so the end crossfades into the start. */
const LOOP_OVERLAP_SECONDS: Record<Channel, number> = {
  music: 3,
  weather: 0,
  place0: 0,
  place1: 0,
  place2: 0,
};

type Loaded = { buffer: AudioBuffer; norm: number };
type Voice = {
  key: string;
  gain: GainNode;
  sources: Set<AudioBufferSourceNode>;
  timer: ReturnType<typeof setTimeout> | null;
  stopped: boolean;
};

/** Gain that brings the buffer's RMS level to the target loudness. */
function normalizationGain(buffer: AudioBuffer, targetDbfs: number) {
  let sum = 0;
  let count = 0;
  const step = Math.max(1, Math.floor(buffer.length / 200_000));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i += step) {
      sum += data[i] * data[i];
      count++;
    }
  }
  const rms = Math.sqrt(sum / Math.max(1, count));
  if (rms < 1e-5) return 1;
  const gain = 10 ** ((targetDbfs - 20 * Math.log10(rms)) / 20);
  return Math.min(MAX_NORM_GAIN, gain);
}

/**
 * Music + up to three place beds + weather. Place channels share one ambience
 * volume bus. Each change crossfades; the same key keeps playing untouched.
 */
export class AudioEngine {
  private ctx = new AudioContext();
  private master = this.ctx.createGain();
  private volumeBuses = {
    music: this.ctx.createGain(),
    ambience: this.ctx.createGain(),
    weather: this.ctx.createGain(),
  };
  private channelBuses = Object.fromEntries(CHANNELS.map((c) => [c, this.ctx.createGain()])) as Record<Channel, GainNode>;
  private voices: Record<Channel, Voice | null> = Object.fromEntries(CHANNELS.map((c) => [c, null])) as Record<Channel, Voice | null>;
  private wanted: Record<Channel, string | null> = Object.fromEntries(CHANNELS.map((c) => [c, null])) as Record<
    Channel,
    string | null
  >;
  private cache = new Map<string, Promise<Loaded>>();

  constructor() {
    this.volumeBuses.music.connect(this.master);
    this.volumeBuses.ambience.connect(this.master);
    this.volumeBuses.weather.connect(this.master);
    this.channelBuses.music.connect(this.volumeBuses.music);
    this.channelBuses.weather.connect(this.volumeBuses.weather);
    for (const p of PLACE_CHANNELS) this.channelBuses[p].connect(this.volumeBuses.ambience);
    this.master.connect(this.ctx.destination);
  }

  get running() {
    return this.ctx.state === "running";
  }

  resume() {
    return this.ctx.resume();
  }

  close() {
    for (const voice of Object.values(this.voices)) {
      if (!voice) continue;
      voice.stopped = true;
      if (voice.timer) clearTimeout(voice.timer);
    }
    this.cache.clear();
    return this.ctx.close();
  }

  setVolume(bus: VolumeBus, value: number) {
    this.volumeBuses[bus].gain.setTargetAtTime(value, this.ctx.currentTime, 0.05);
  }

  setMuted(muted: boolean) {
    this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.05);
  }

  /** Fetch + decode ahead of time so the next scene starts instantly. */
  preload(track: TrackRef | null, channel: Channel = "place0") {
    if (track) this.load(track, channel).catch(() => this.cache.delete(`${channel}:${track.key}`));
  }

  preloadPlaces(tracks: readonly (TrackRef | null)[]) {
    tracks.slice(0, MAX_PLACE_CHANNELS).forEach((t, i) => this.preload(t, PLACE_CHANNELS[i]));
  }

  async play(channel: "music" | "weather", track: TrackRef | null) {
    return this.playChannel(channel, track);
  }

  /** Play up to three place beds; unused slots fade out. */
  async playPlaces(tracks: readonly (TrackRef | null)[]) {
    const padded: (TrackRef | null)[] = [...tracks.slice(0, MAX_PLACE_CHANNELS)];
    while (padded.length < MAX_PLACE_CHANNELS) padded.push(null);
    await Promise.all(PLACE_CHANNELS.map((ch, i) => this.playChannel(ch, padded[i])));
  }

  private async playChannel(channel: Channel, track: TrackRef | null) {
    const key = track?.key ?? null;
    if (this.wanted[channel] === key) return;
    this.wanted[channel] = key;

    if (!track) {
      this.fadeOut(channel);
      return;
    }
    let loaded: Loaded;
    try {
      loaded = await this.load(track, channel);
    } catch (err) {
      this.cache.delete(`${channel}:${track.key}`);
      if (this.wanted[channel] === key) this.wanted[channel] = null;
      console.warn("[audio] load failed", track.key, err);
      return;
    }
    // A newer request may have arrived while decoding.
    if (this.wanted[channel] !== key || this.voices[channel]?.key === key) return;

    this.fadeOut(channel);
    const now = this.ctx.currentTime;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(loaded.norm, now + FADE_SECONDS);
    gain.connect(this.channelBuses[channel]);
    const voice: Voice = { key: track.key, gain, sources: new Set(), timer: null, stopped: false };
    this.voices[channel] = voice;

    const overlap = Math.min(LOOP_OVERLAP_SECONDS[channel], loaded.buffer.duration / 4);
    if (overlap > 0) {
      this.scheduleIteration(voice, loaded.buffer, overlap, now, true);
    } else {
      const source = this.ctx.createBufferSource();
      source.buffer = loaded.buffer;
      source.loop = true;
      source.connect(gain);
      source.start(now);
      voice.sources.add(source);
    }
  }

  /** One pass of the buffer; the next pass starts `overlap` seconds before this one ends. */
  private scheduleIteration(voice: Voice, buffer: AudioBuffer, overlap: number, when: number, first: boolean) {
    if (voice.stopped) return;
    const gain = this.ctx.createGain();
    gain.connect(voice.gain);
    const end = when + buffer.duration;
    if (first) {
      gain.gain.setValueAtTime(1, when);
    } else {
      gain.gain.setValueAtTime(0, when);
      gain.gain.linearRampToValueAtTime(1, when + overlap);
    }
    gain.gain.setValueAtTime(1, end - overlap);
    gain.gain.linearRampToValueAtTime(0, end);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.start(when);
    source.stop(end + 0.05);
    voice.sources.add(source);
    source.onended = () => {
      voice.sources.delete(source);
      gain.disconnect();
    };

    const nextAt = end - overlap;
    voice.timer = setTimeout(
      () => this.scheduleIteration(voice, buffer, overlap, nextAt, false),
      Math.max(0, (nextAt - this.ctx.currentTime - 1) * 1000),
    );
  }

  private fadeOut(channel: Channel) {
    const voice = this.voices[channel];
    if (!voice) return;
    this.voices[channel] = null;
    voice.stopped = true;
    if (voice.timer) clearTimeout(voice.timer);
    const now = this.ctx.currentTime;
    voice.gain.gain.cancelScheduledValues(now);
    voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
    voice.gain.gain.linearRampToValueAtTime(0, now + FADE_SECONDS);
    const sources = [...voice.sources];
    for (const s of sources) s.stop(now + FADE_SECONDS + 0.05);
    sources.at(-1)?.addEventListener("ended", () => voice.gain.disconnect());
  }

  /** Cached per channel because the loudness target differs. */
  private load(track: TrackRef, channel: Channel) {
    const cacheKey = `${channel}:${track.key}`;
    let promise = this.cache.get(cacheKey);
    if (!promise) {
      promise = fetch(track.url)
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.arrayBuffer();
        })
        .then((data) => this.ctx.decodeAudioData(data))
        .then((buffer) => ({ buffer, norm: normalizationGain(buffer, TARGET_DBFS[channel]) }));
      this.cache.set(cacheKey, promise);
    }
    return promise;
  }
}
